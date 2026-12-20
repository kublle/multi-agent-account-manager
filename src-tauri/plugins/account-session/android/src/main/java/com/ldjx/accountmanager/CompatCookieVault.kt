package com.ldjx.accountmanager

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.CookieManager
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 鸿蒙/旧 WebView 兼容模式多账号保险库。
 *
 * MULTI_PROFILE 不可用时所有 WebView 共用一个 Cookie jar。本保险库按账号
 * 保存各平台域名下的 Cookie 与 localStorage 快照，切换账号时先保存上一个
 * 同平台账号、清掉该平台域名下当前 Cookie、再恢复目标账号的 Cookie，
 * 实现伪隔离。不同平台域名互不影响，可同时在线；同平台多账号在群聊中
 * 串行切换（见 GroupWebViewPool 兼容锁），不能真并行。
 *
 * 数据以 Android Keystore AES-GCM 加密后存 SharedPreferences；
 * Keystore 不可用时退回应用私有明文存储（仍不出应用沙箱）。
 */
object CompatCookieVault {
    private const val PREFS = "compat_cookie_vault"
    private const val KEY_ALIAS = "botqun_compat_vault_key"
    private const val ACTIVE_PREFIX = "active:"
    private const val ACCOUNT_PREFIX = "acct:"

    fun isCompatMode(): Boolean =
        !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)

    /** 当前共享 Cookie jar 里生效的是哪个账号（鸿蒙串号防护判断用）。 */
    fun activeUuid(context: Context, providerId: String): String? =
        if (!isCompatMode()) null
        else runCatching { prefs(context).getString(ACTIVE_PREFIX + providerId, null) }.getOrNull()

    @Synchronized
    fun activate(
        context: Context,
        providerId: String,
        uuid: String,
        entryUrl: String,
        allowedHosts: List<String>,
    ) {
        if (!isCompatMode()) return
        runCatching {
            val hosts = collectHosts(entryUrl, allowedHosts)
            val prefs = prefs(context)
            val prevUuid = prefs.getString(ACTIVE_PREFIX + providerId, null)
            if (prevUuid != null && prevUuid != uuid) {
                // 保存上一个同平台账号当前 Cookie 后再切换，避免串号/丢登录。
                saveInternal(context, prevUuid, hosts)
            }
            if (prevUuid != uuid) {
                expireCookiesForHosts(hosts)
                restoreCookies(context, uuid, hosts)
            }
            // 记录该账号的域名集合，后续保存/删除时用。
            val record = loadRecord(context, uuid)
            record.put("providerId", providerId)
            record.put("hosts", org.json.JSONArray(hosts))
            storeRecord(context, uuid, record)
            prefs.edit().putString(ACTIVE_PREFIX + providerId, uuid).apply()
            CookieManager.getInstance().flush()
        }
    }

    @Synchronized
    fun saveCurrent(
        context: Context,
        providerId: String,
        uuid: String,
        entryUrl: String,
        allowedHosts: List<String>,
    ) {
        if (!isCompatMode()) return
        runCatching {
            val hosts = collectHosts(entryUrl, allowedHosts)
            saveInternal(context, uuid, hosts)
            prefs(context).edit().putString(ACTIVE_PREFIX + providerId, uuid).apply()
        }
    }

    @Synchronized
    fun saveLocalStorage(context: Context, uuid: String, origin: String, json: String) {
        if (!isCompatMode() || json.isBlank() || json.length > 2_000_000) return
        runCatching {
            val record = loadRecord(context, uuid)
            val origins = record.optJSONObject("localStorage") ?: JSONObject()
            origins.put(origin, JSONObject(json))
            record.put("localStorage", origins)
            storeRecord(context, uuid, record)
        }
    }

    fun localStorageFor(context: Context, uuid: String, origin: String): String? {
        if (!isCompatMode()) return null
        return runCatching {
            loadRecord(context, uuid)
                .optJSONObject("localStorage")
                ?.optJSONObject(origin)
                ?.toString()
        }.getOrNull()
    }

    @Synchronized
    fun delete(context: Context, uuid: String) {
        runCatching {
            val prefs = prefs(context)
            val editor = prefs.edit().remove(ACCOUNT_PREFIX + uuid)
            for (key in prefs.all.keys) {
                if (key.startsWith(ACTIVE_PREFIX) && prefs.getString(key, null) == uuid) {
                    editor.remove(key)
                }
            }
            editor.apply()
        }
    }

    private fun collectHosts(entryUrl: String, allowedHosts: List<String>): List<String> {
        val hosts = linkedSetOf<String>()
        runCatching { Uri.parse(entryUrl).host?.let { hosts.add(it.lowercase()) } }
        for (host in allowedHosts) {
            val clean = host.trim().lowercase().removePrefix("*.").trim('.')
            if (clean.isNotEmpty() && !clean.contains('/')) hosts.add(clean)
        }
        // 父域名变体：登录 Cookie 常挂在父域名上，一并保存/清理。
        val expanded = linkedSetOf<String>()
        for (host in hosts) {
            expanded.add(host)
            val parts = host.split('.')
            if (parts.size > 2) expanded.add(parts.drop(1).joinToString("."))
        }
        return expanded.toList()
    }

    private fun saveInternal(context: Context, uuid: String, hosts: List<String>) {
        val cm = CookieManager.getInstance()
        cm.flush()
        val record = loadRecord(context, uuid)
        val cookies = record.optJSONObject("cookies") ?: JSONObject()
        for (host in hosts) {
            // https 与 http 两边都取并合并：部分国内平台登录 Cookie 挂在
            // http 域或混合内容下，只取 https 会丢登录态。
            val merged = linkedMapOf<String, String>()
            for (scheme in listOf("https", "http")) {
                val value = runCatching { cm.getCookie("$scheme://$host/") }.getOrNull()
                if (value.isNullOrBlank()) continue
                for (pair in value.split(';')) {
                    val kv = pair.trim()
                    val name = kv.substringBefore('=').trim()
                    if (name.isNotEmpty() && kv.contains('=')) merged[name] = kv
                }
            }
            if (merged.isNotEmpty()) cookies.put(host, merged.values.joinToString("; "))
        }
        record.put("cookies", cookies)
        storeRecord(context, uuid, record)
    }

    private fun expireCookiesForHosts(hosts: List<String>) {
        val cm = CookieManager.getInstance()
        for (host in hosts) {
            val current = runCatching { cm.getCookie("https://$host/") }.getOrNull() ?: continue
            for (pair in current.split(';')) {
                val name = pair.substringBefore('=').trim()
                if (name.isEmpty()) continue
                // 覆盖 host-only 与父域名两种作用域。
                cm.setCookie("https://$host/", "$name=; Max-Age=0; Path=/")
                cm.setCookie("https://$host/", "$name=; Max-Age=0; Path=/; Secure")
                cm.setCookie("https://$host/", "$name=; Max-Age=0; Path=/; Domain=$host")
                cm.setCookie("https://$host/", "$name=; Max-Age=0; Path=/; Domain=.$host")
                cm.setCookie("https://$host/", "$name=; Max-Age=0; Path=/; Domain=.$host; Secure")
                cm.setCookie("http://$host/", "$name=; Max-Age=0; Path=/")
                cm.setCookie("http://$host/", "$name=; Max-Age=0; Path=/; Domain=.$host")
            }
        }
        cm.flush()
    }

    private fun restoreCookies(context: Context, uuid: String, hosts: List<String>) {
        val cookies = loadRecord(context, uuid).optJSONObject("cookies") ?: return
        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        for (host in hosts) {
            val value = cookies.optString(host, "")
            if (value.isBlank()) continue
            for (pair in value.split(';')) {
                val kv = pair.trim()
                if (kv.contains('=')) {
                    // 带 Secure 恢复：原登录 Cookie 多为 Secure，不带会被
                    // WebView 降级/拒绝，表现为切回账号要重新登录。
                    cm.setCookie("https://$host/", "$kv; Path=/; Domain=.$host; Secure")
                }
            }
        }
        cm.flush()
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun loadRecord(context: Context, uuid: String): JSONObject {
        val raw = prefs(context).getString(ACCOUNT_PREFIX + uuid, null) ?: return JSONObject()
        val plain = decrypt(raw) ?: raw
        return runCatching { JSONObject(plain) }.getOrDefault(JSONObject())
    }

    private fun storeRecord(context: Context, uuid: String, record: JSONObject) {
        val plain = record.toString()
        val stored = encrypt(plain) ?: plain
        prefs(context).edit().putString(ACCOUNT_PREFIX + uuid, stored).apply()
    }

    private fun secretKey(): SecretKey? = runCatching {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
            ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
                init(
                    KeyGenParameterSpec.Builder(
                        KEY_ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                    )
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .build()
                )
                generateKey()
            }
    }.getOrNull()

    private fun encrypt(plain: String): String? = runCatching {
        val key = secretKey() ?: return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
        val body = Base64.encodeToString(
            cipher.doFinal(plain.toByteArray(Charsets.UTF_8)),
            Base64.NO_WRAP,
        )
        "enc:$iv:$body"
    }.getOrNull()

    private fun decrypt(stored: String): String? {
        if (!stored.startsWith("enc:")) return null
        return runCatching {
            val key = secretKey() ?: return null
            val parts = stored.split(':', limit = 3)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                key,
                GCMParameterSpec(128, Base64.decode(parts[1], Base64.NO_WRAP)),
            )
            String(cipher.doFinal(Base64.decode(parts[2], Base64.NO_WRAP)), Charsets.UTF_8)
        }.getOrNull()
    }
}
