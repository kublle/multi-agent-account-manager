package com.ldjx.accountmanager

import android.content.Context
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 崩溃/异常日志：写到应用私有目录 files/crash.log（保留最近约 200KB），
 * 同时打 logcat。真机卡死/退出后可据此定位，不记录任何账号凭证。
 */
object CrashLog {
    private const val TAG = "BOTQun"
    private const val MAX_BYTES = 200_000L
    @Volatile private var installed = false
    @Volatile private var appContext: Context? = null

    fun install(context: Context) {
        appContext = context.applicationContext
        if (installed) return
        installed = true
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching { write("UNCAUGHT thread=${thread.name}", error) }
            // 登录态落盘后再交给系统处理，避免崩溃丢 cookie
            runCatching {
                androidx.webkit.ProfileStore.getInstance().allProfileNames.forEach { name ->
                    runCatching {
                        androidx.webkit.ProfileStore.getInstance().getProfile(name)
                            ?.cookieManager?.flush()
                    }
                }
            }
            if (previous != null) {
                previous.uncaughtException(thread, error)
            } else {
                android.os.Process.killProcess(android.os.Process.myPid())
            }
        }
        log("CrashLog installed")
    }

    fun log(message: String) {
        Log.i(TAG, message)
        runCatching { append("${timestamp()} INFO $message\n") }
    }

    fun write(what: String, error: Throwable) {
        Log.e(TAG, what, error)
        runCatching {
            append("${timestamp()} ERROR $what\n${Log.getStackTraceString(error)}\n")
        }
    }

    private fun timestamp(): String =
        SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())

    @Synchronized
    private fun append(text: String) {
        val ctx = appContext ?: return
        val file = File(ctx.filesDir, "crash.log")
        if (file.exists() && file.length() > MAX_BYTES) {
            val tail = file.readText().takeLast((MAX_BYTES / 2).toInt())
            file.writeText(tail)
        }
        file.appendText(text)
    }
}
