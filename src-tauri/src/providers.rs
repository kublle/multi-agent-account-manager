use serde::{Deserialize, Serialize};
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ProviderId(String);

impl ProviderId {
    pub fn muse() -> Self {
        Self("muse".to_string())
    }

    pub fn hark() -> Self {
        Self("hark".to_string())
    }

    pub fn api() -> Self {
        Self("api".to_string())
    }

    pub fn cli() -> Self {
        Self("cli".to_string())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn is_muse(&self) -> bool {
        self.0 == "muse"
    }

    pub fn is_hark(&self) -> bool {
        self.0 == "hark"
    }

    /// 小豆：豆包原生通道，与豆包网页版（doubao）是两个独立平台。
    pub fn is_xiaodou(&self) -> bool {
        self.0 == "xiaodou"
    }

    pub fn is_api(&self) -> bool {
        self.0 == "api"
    }

    pub fn is_cli(&self) -> bool {
        self.0 == "cli"
    }

    #[cfg_attr(not(desktop), allow(dead_code))]
    pub fn is_external(&self) -> bool {
        self.is_api() || self.is_cli()
    }

    pub fn is_builtin(&self) -> bool {
        self.is_muse() || self.is_hark()
    }

    pub fn parse(value: &str) -> Option<Self> {
        let clean = canonical_provider_id(value);
        let valid = !clean.is_empty()
            && clean.len() <= 32
            && clean
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphanumeric())
            && clean.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        if valid {
            Some(Self(clean))
        } else {
            None
        }
    }

    pub fn from_slug(value: &str) -> Self {
        Self(canonical_provider_id(value))
    }
}

/// 旧 id 兼容：DSH 与 DeepSeek Harness 已合并为一项，旧 "dsh" 一律归一到
/// "deepseek-harness"，旧账号/群成员/自定义配置不丢。
pub fn canonical_provider_id(value: &str) -> String {
    let clean = value.trim().to_ascii_lowercase();
    if clean == "dsh" {
        "deepseek-harness".to_string()
    } else {
        clean
    }
}

/// 自定义平台 slug 是否与内置/预设冲突。入口为空的自部署预设
/// （DeepSeek Harness（DSH））允许同 id 自定义记录补入口网址；
/// 其余内置/预设禁止被自定义记录覆盖。
pub fn is_reserved_provider_slug(value: &str) -> bool {
    let id = canonical_provider_id(value);
    if builtin_provider_specs()
        .iter()
        .any(|p| p.info.id.as_str() == id)
    {
        return true;
    }
    preset_provider_specs()
        .iter()
        .any(|p| p.info.id.as_str() == id && !p.info.entry_url.is_empty())
}

/// callback_origins 只保留 origin（scheme://host[:port]），不带路径。
pub fn origin_of(url: &str) -> Option<String> {
    let parsed = Url::parse(url.trim()).ok()?;
    let origin = parsed.origin().ascii_serialization();
    if origin == "null" {
        None
    } else {
        Some(origin)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInfo {
    pub id: ProviderId,
    pub name: String,
    pub short_name: String,
    pub enabled: bool,
    pub status_text: String,
    pub entry_url: String,
    pub homepage_url: String,
    pub callback_origins: Vec<String>,
    pub verified_methods: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct ProviderSpec {
    pub info: ProviderInfo,
    pub allowed_hosts: Vec<String>,
}

pub fn builtin_provider_specs() -> Vec<ProviderSpec> {
    vec![
        ProviderSpec {
            info: ProviderInfo {
                id: ProviderId::muse(),
                name: "Muse · Meta".to_string(),
                short_name: "Muse".to_string(),
                enabled: true,
                status_text: "已启用".to_string(),
                entry_url: "https://muse.ai/".to_string(),
                homepage_url: "https://muse.ai/".to_string(),
                callback_origins: vec![
                    "https://muse.ai".to_string(),
                    "https://www.muse.ai".to_string(),
                ],
                verified_methods: vec!["email".to_string(), "phone".to_string()],
            },
            allowed_hosts: vec![
                "muse.ai".to_string(),
                "meta.com".to_string(),
                "meta.ai".to_string(),
                "metaaiusercontent.com".to_string(),
                "ecto1usercontent.com".to_string(),
                "meta-agents-apps.workers.dev".to_string(),
                "facebook.com".to_string(),
                "fbsbx.com".to_string(),
                "fbcdn.net".to_string(),
                "instagram.com".to_string(),
                "cdninstagram.com".to_string(),
                "fb.com".to_string(),
                "appleid.apple.com".to_string(),
                "idmsa.apple.com".to_string(),
            ],
        },
        ProviderSpec {
            info: ProviderInfo {
                id: ProviderId::hark(),
                name: "Hark".to_string(),
                short_name: "Hark".to_string(),
                enabled: true,
                status_text: "已启用".to_string(),
                entry_url: "https://app.hark.com/".to_string(),
                homepage_url: "https://hark.com/".to_string(),
                callback_origins: vec![
                    "https://app.hark.com".to_string(),
                    "https://hark.com".to_string(),
                ],
                verified_methods: vec![
                    "email".to_string(),
                    "phone".to_string(),
                    "apple".to_string(),
                ],
            },
            allowed_hosts: vec![
                "app.hark.com".to_string(),
                "hark.com".to_string(),
                "appleid.apple.com".to_string(),
                "idmsa.apple.com".to_string(),
            ],
        },
    ]
}

pub fn resolve_provider(id: &ProviderId) -> Option<ProviderSpec> {
    let canonical = ProviderId::from_slug(id.as_str());
    if let Some(spec) = builtin_provider_specs()
        .into_iter()
        .find(|p| p.info.id == canonical)
    {
        return Some(spec);
    }
    // 有托管入口的预设优先于同 id 自定义记录，防止 slug 冲突覆盖预设；
    // 入口为空的自部署预设（DSH）则由同 id 自定义记录补入口。
    if let Some(spec) = preset_provider_specs()
        .into_iter()
        .find(|p| p.info.id == canonical && !p.info.entry_url.is_empty())
    {
        return Some(spec);
    }
    if let Some(rec) = custom_providers()
        .into_iter()
        .find(|r| canonical_provider_id(&r.id) == canonical.as_str())
    {
        return Some(rec.to_spec());
    }
    preset_provider_specs()
        .into_iter()
        .find(|p| p.info.id == canonical)
}

pub fn all_provider_infos() -> Vec<ProviderInfo> {
    let mut infos: Vec<ProviderInfo> = builtin_provider_specs()
        .into_iter()
        .map(|p| p.info)
        .collect();
    // 先放有入口的预设，再放自定义（DSH 自部署入口/纯自定义），
    // 最后放入口为空的占位预设；同 id 只出现一次，DSH 只出现合并项。
    for spec in preset_provider_specs() {
        if !spec.info.entry_url.is_empty() && !infos.iter().any(|i| i.id == spec.info.id) {
            infos.push(spec.info);
        }
    }
    for rec in custom_providers() {
        let spec = rec.to_spec();
        if !infos.iter().any(|i| i.id == spec.info.id) {
            infos.push(spec.info);
        }
    }
    for spec in preset_provider_specs() {
        if !infos.iter().any(|i| i.id == spec.info.id) {
            infos.push(spec.info);
        }
    }
    infos
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NavigationDecision {
    AllowBlank,
    AllowHttps,
    ExternalGoogleOAuth,
    Deny,
}

pub fn host_matches(host: &str, domain: &str) -> bool {
    if host.eq_ignore_ascii_case(domain) {
        return true;
    }
    let suffix = format!(".{}", domain.to_ascii_lowercase());
    host.to_ascii_lowercase().ends_with(&suffix)
}

const EMBEDDED_WIDGET_HOSTS: &[&str] = &[
    "challenges.cloudflare.com",
    "turnstile.cloudflare.com",
    "hcaptcha.com",
    "recaptcha.net",
    "recaptcha.google.com",
    "gstatic.com",
    "fbsbx.com",
    "arkoselabs.com",
    "funcaptcha.com",
    "friendlycaptcha.com",
    "geetest.com",
    "captcha-delivery.com",
    "firebaseapp.com",
    "stripe.com",
    "stripecdn.com",
];

fn is_embedded_widget_url(url: &Url, host: &str) -> bool {
    if EMBEDDED_WIDGET_HOSTS
        .iter()
        .any(|allowed| host_matches(host, allowed))
    {
        return true;
    }
    (host.eq_ignore_ascii_case("www.google.com") || host.eq_ignore_ascii_case("google.com"))
        && url.path().starts_with("/recaptcha")
}

pub fn classify_top_level_url(
    spec: &ProviderSpec,
    url: &Url,
    allow_blank: bool,
) -> NavigationDecision {
    let raw = url.as_str();
    if raw == "about:srcdoc" || raw.starts_with("blob:https://") || raw.starts_with("blob:null/") {
        return NavigationDecision::AllowBlank;
    }
    if allow_blank && raw == "about:blank" {
        return NavigationDecision::AllowBlank;
    }
    if url.scheme() != "https" {
        return NavigationDecision::Deny;
    }
    let Some(host) = url.host_str() else {
        return NavigationDecision::Deny;
    };
    if host_matches(host, "accounts.google.com") {
        return NavigationDecision::ExternalGoogleOAuth;
    }
    if spec
        .allowed_hosts
        .iter()
        .any(|allowed| host_matches(host, allowed))
        || is_embedded_widget_url(url, host)
    {
        NavigationDecision::AllowHttps
    } else {
        NavigationDecision::Deny
    }
}

pub fn is_verified_callback_origin(spec: &ProviderSpec, url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let origin = url.origin().ascii_serialization();
    spec.info
        .callback_origins
        .iter()
        .any(|allowed| origin_of(allowed).is_some_and(|o| o.eq_ignore_ascii_case(&origin)))
}

/// 自定义 Agent 平台（通用接入）：爹地填任意网址即可加账号。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderRecord {
    pub id: String,
    pub name: String,
    pub entry_url: String,
    #[serde(default)]
    pub homepage_url: String,
    #[serde(default)]
    pub allowed_hosts: Vec<String>,
    #[serde(default)]
    pub quota_url: Option<String>,
    #[serde(default)]
    pub quota_json_path: Option<String>,
    #[serde(default)]
    pub created_at_ms: u64,
}

impl CustomProviderRecord {
    pub fn to_spec(&self) -> ProviderSpec {
        let host = Url::parse(&self.entry_url)
            .ok()
            .and_then(|u| u.host_str().map(|h| h.to_string()))
            .unwrap_or_default();
        let mut allowed = self.allowed_hosts.clone();
        if !host.is_empty() && !allowed.iter().any(|h| h.eq_ignore_ascii_case(&host)) {
            allowed.push(host.clone());
        }
        // 常见登录域名放行，避免 OAuth 跳转被拦
        for extra in [
            "accounts.google.com",
            "appleid.apple.com",
            "login.microsoftonline.com",
            "login.live.com",
            "github.com",
        ] {
            if !allowed.iter().any(|h| h == extra) {
                allowed.push(extra.to_string());
            }
        }
        let canonical = canonical_provider_id(&self.id);
        let display_name = if canonical == "deepseek-harness" {
            "DeepSeek Harness（DSH）".to_string()
        } else {
            self.name.clone()
        };
        ProviderSpec {
            info: ProviderInfo {
                id: ProviderId::from_slug(&self.id),
                name: display_name.clone(),
                short_name: display_name,
                enabled: true,
                status_text: "已启用".to_string(),
                entry_url: self.entry_url.clone(),
                homepage_url: if self.homepage_url.is_empty() {
                    self.entry_url.clone()
                } else {
                    self.homepage_url.clone()
                },
                callback_origins: origin_of(&self.entry_url).into_iter().collect(),
                verified_methods: vec!["email".to_string()],
            },
            allowed_hosts: allowed,
        }
    }
}

/// 内置预设平台（下拉菜单）：爹地点名的平台后端必须全部有配置，
/// 否则添加/选平台/群聊资格校验会报“未找到对应的服务配置”，成员还会被判不可用。
/// DeepSeek Harness（DSH）是自部署服务、没有官方托管入口：预设先占位，
/// 爹地填自己部署的网址后由同 id 自定义配置补入口；旧 id "dsh" 兼容归一。
pub fn preset_provider_specs() -> Vec<ProviderSpec> {
    let mk = |id: &str, name: &str, entry: &str, hosts: &[&str]| ProviderSpec {
        info: ProviderInfo {
            id: ProviderId::from_slug(id),
            name: name.to_string(),
            short_name: name.to_string(),
            enabled: true,
            status_text: if entry.is_empty() {
                "需填写自部署网址".to_string()
            } else {
                "已启用".to_string()
            },
            entry_url: entry.to_string(),
            homepage_url: entry.to_string(),
            callback_origins: origin_of(entry).into_iter().collect(),
            verified_methods: vec!["email".to_string()],
        },
        allowed_hosts: hosts.iter().map(|h| h.to_string()).collect(),
    };
    // 入口为登录页、官网为首页的平台（Today AI）：entry 决定添加账号打开的
    // 登录入口，homepage 保留官网；allowed_hosts 放行 todayai.cn 全子域，
    // 多账号隔离走通用 uuid profile，与其他网页平台一致。
    let mk_home = |id: &str, name: &str, entry: &str, home: &str, hosts: &[&str]| ProviderSpec {
        info: ProviderInfo {
            id: ProviderId::from_slug(id),
            name: name.to_string(),
            short_name: name.to_string(),
            enabled: true,
            status_text: "已启用".to_string(),
            entry_url: entry.to_string(),
            homepage_url: home.to_string(),
            callback_origins: origin_of(entry).into_iter().collect(),
            verified_methods: vec!["email".to_string(), "phone".to_string()],
        },
        allowed_hosts: hosts.iter().map(|h| h.to_string()).collect(),
    };
    vec![
        mk_home(
            "todayai",
            "Today AI",
            "https://todayai.cn/login",
            "https://todayai.cn/",
            &[
                "todayai.cn",
                "accounts.google.com",
                "appleid.apple.com",
                "github.com",
                "weixin.qq.com",
                "qq.com",
                "alipay.com",
                "weibo.com",
                "baidu.com",
            ],
        ),
        mk(
            "chatgpt",
            "ChatGPT",
            "https://chatgpt.com/",
            &[
                "chatgpt.com",
                "openai.com",
                "auth.openai.com",
                "oaistatic.com",
                "oaiusercontent.com",
                "challenges.cloudflare.com",
                "accounts.google.com",
                "appleid.apple.com",
                "login.microsoftonline.com",
                "login.live.com",
            ],
        ),
        mk(
            "grok",
            "Grok",
            "https://grok.com/",
            &[
                "grok.com",
                "x.ai",
                "accounts.x.ai",
                "x.com",
                "challenges.cloudflare.com",
                "accounts.google.com",
                "appleid.apple.com",
                "github.com",
            ],
        ),
        mk(
            "deepseek",
            "DeepSeek",
            "https://chat.deepseek.com/",
            &[
                "chat.deepseek.com",
                "deepseek.com",
                "challenges.cloudflare.com",
                "accounts.google.com",
                "weixin.qq.com",
                "qq.com",
            ],
        ),
        mk("deepseek-harness", "DeepSeek Harness（DSH）", "", &[]),
        mk(
            "gemini",
            "Gemini",
            "https://gemini.google.com/",
            &[
                "gemini.google.com",
                "google.com",
                "accounts.google.com",
                "gstatic.com",
                "googleusercontent.com",
            ],
        ),
        mk(
            "claude",
            "Claude",
            "https://claude.ai/",
            &[
                "claude.ai",
                "anthropic.com",
                "accounts.anthropic.com",
                "challenges.cloudflare.com",
                "accounts.google.com",
                "appleid.apple.com",
            ],
        ),
        mk(
            "workbuddy",
            "WorkBuddy",
            "https://www.workbuddy.cn/app",
            &[
                "workbuddy.cn",
                "tencent.com",
                "qq.com",
                "weixin.qq.com",
                "accounts.google.com",
                "github.com",
            ],
        ),
        mk(
            "xingchen",
            "星辰超级智能体",
            "https://agent.teleai.com.cn/teleagent",
            &["teleai.com.cn", "189.cn", "chinatelecom.com.cn"],
        ),
        mk(
            "yuanbao",
            "腾讯元宝",
            "https://yuanbao.tencent.com/",
            &["yuanbao.tencent.com", "tencent.com", "qq.com", "weixin.qq.com"],
        ),
        mk(
            "tiangong",
            "天工智能体",
            "https://www.tiangong.cn/",
            &["tiangong.cn", "skywork.ai"],
        ),
        // 千问（原通义千问，国内版）：对话入口 qianwen.com，不用海外
        // chat.qwen.ai，也不用已变实验室展示站的 tongyi.aliyun.com。
        // 放行域名只加必需：qianwen.com 本站、alicdn.com 静态资源、
        // aliyun.com 阿里账号、taobao.com 淘宝授权、alipay.com 支付宝
        // 授权、appleid.apple.com Apple 登录。登录跳转真机待验。
        mk(
            "qianwen",
            "千问",
            "https://www.qianwen.com/",
            &[
                "qianwen.com",
                "alicdn.com",
                "aliyun.com",
                "taobao.com",
                "alipay.com",
                "appleid.apple.com",
            ],
        ),
        // Qoder 是桌面 IDE/智能体平台，网页入口为官网登录；群聊抓取走通用适配。
        mk(
            "qoder",
            "Qoder",
            "https://qoder.com/",
            &["qoder.com", "qoder.cn", "aliyun.com", "github.com", "accounts.google.com"],
        ),
        // Tabbit 是桌面 AI 浏览器，国内版官网 tabbit.com；网页入口为官网登录。
        mk(
            "tabbit",
            "Tabbit",
            "https://www.tabbit.com/",
            &["tabbit.com", "tabbit.ai", "meituan.com"],
        ),
        mk(
            "doubao",
            "豆包 Doubao",
            "https://www.doubao.com/chat/",
            &[
                "doubao.com",
                "bytedance.com",
                "snssdk.com",
                "douyin.com",
                "byteimg.com",
                "zijieapi.com",
                "toutiao.com",
            ],
        ),
        // 小豆（原生通道）：独立平台，登录页同为豆包站点取 session，群聊走原生协议直连，与豆包网页账号隔离。
        mk(
            "xiaodou",
            "小豆（原生）",
            "https://www.doubao.com/chat/",
            &[
                "doubao.com",
                "bytedance.com",
                "snssdk.com",
                "douyin.com",
                "byteimg.com",
                "zijieapi.com",
                "toutiao.com",
            ],
        ),
    ]
}

static CUSTOM_PROVIDERS: std::sync::RwLock<Vec<CustomProviderRecord>> =
    std::sync::RwLock::new(Vec::new());

pub fn set_custom_providers(list: Vec<CustomProviderRecord>) {
    if let Ok(mut guard) = CUSTOM_PROVIDERS.write() {
        *guard = list;
    }
}

pub fn custom_providers() -> Vec<CustomProviderRecord> {
    CUSTOM_PROVIDERS
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_named_platform_resolves_to_a_service_config() {
        // 爹地点名的平台逐个核查：后端缺配置会报“未找到对应的服务配置”，
        // 群聊成员还会被判不可用。自定义网址走 custom 记录，不在此列。
        for id in [
            "muse",
            "hark",
            "chatgpt",
            "grok",
            "doubao",
            "xiaodou",
            "deepseek",
            "deepseek-harness",
            "gemini",
            "claude",
            "xingchen",
            "dsh",
            "workbuddy",
            "todayai",
            "yuanbao",
            "tiangong",
            "qianwen",
            "qoder",
            "tabbit",
        ] {
            let spec = resolve_provider(&ProviderId::from_slug(id))
                .unwrap_or_else(|| panic!("平台 {id} 缺服务配置"));
            assert!(spec.info.enabled, "平台 {id} 未启用");
        }
        // DSH 旧 id 兼容归一到合并项，名称统一。
        let dsh = resolve_provider(&ProviderId::from_slug("dsh")).unwrap();
        assert_eq!(dsh.info.id.as_str(), "deepseek-harness");
        assert_eq!(dsh.info.name, "DeepSeek Harness（DSH）");
        assert_eq!(
            all_provider_infos()
                .iter()
                .filter(|i| i.id.as_str() == "deepseek-harness" || i.id.as_str() == "dsh")
                .count(),
            1
        );
        // callback_origins 只取 origin，不带路径。
        assert!(
            resolve_provider(&ProviderId::from_slug("codex")).is_none(),
            "Codex 平台已删"
        );
        let chatgpt = resolve_provider(&ProviderId::from_slug("chatgpt")).unwrap();
        assert_eq!(
            chatgpt.info.callback_origins,
            vec!["https://chatgpt.com".to_string()]
        );
        let xingchen = resolve_provider(&ProviderId::from_slug("xingchen")).unwrap();
        assert_eq!(
            xingchen.info.callback_origins,
            vec!["https://agent.teleai.com.cn".to_string()]
        );
        // Today AI：登录入口/官网/域名放行，排在预设靠前。
        let todayai = resolve_provider(&ProviderId::from_slug("todayai")).unwrap();
        assert_eq!(todayai.info.entry_url, "https://todayai.cn/login");
        assert_eq!(todayai.info.homepage_url, "https://todayai.cn/");
        assert!(todayai.allowed_hosts.iter().any(|h| h == "todayai.cn"));
        assert_eq!(preset_provider_specs()[0].info.id.as_str(), "todayai");
        assert!(is_reserved_provider_slug("todayai"));
        assert!(is_reserved_provider_slug("chatgpt"));
        assert!(is_reserved_provider_slug("muse"));
        assert!(!is_reserved_provider_slug("dsh"));
        assert!(!is_reserved_provider_slug("my-agent"));
        // 有托管登录页的平台必须有入口网址；自部署的 DSH 允许先占位。
        for id in [
            "chatgpt",
            "grok",
            "doubao",
            "xiaodou",
            "deepseek",
            "gemini",
            "claude",
            "xingchen",
            "workbuddy",
            "todayai",
            "yuanbao",
            "tiangong",
            "qianwen",
            "qoder",
            "tabbit",
        ] {
            let spec = resolve_provider(&ProviderId::from_slug(id)).unwrap();
            assert!(!spec.info.entry_url.is_empty(), "平台 {id} 缺入口网址");
            assert!(!spec.allowed_hosts.is_empty(), "平台 {id} 缺放行域名");
        }
    }
}
