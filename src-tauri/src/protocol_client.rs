// 原生协议直连共用客户端（精简移植自原作者 protocol_client，仅保留小豆所需部分）。
use crate::storage::GroupMediaAttachment;
use std::time::Duration;

pub const CHROME_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

#[derive(Debug)]
pub enum ProtocolOutcome<T> {
  Ok(T),
  NeedsAuth(String),
  FallbackWebView(String),
}

#[derive(Debug, Clone)]
pub struct ProtocolReply {
  pub text: String,
  pub media: Vec<GroupMediaAttachment>,
  pub thread_url: Option<String>,
}

pub fn build_protocol_http_client(
  proxy_url: Option<&url::Url>,
  timeout_secs: u64,
) -> Result<reqwest::Client, String> {
  let mut builder = crate::platform::new_reqwest_client_builder()
    .user_agent(CHROME_UA)
    .connect_timeout(Duration::from_secs(10))
    .timeout(Duration::from_secs(timeout_secs))
    .pool_idle_timeout(Duration::from_secs(30))
    .pool_max_idle_per_host(4);
  if let Some(upstream) = proxy_url {
    let proxy = reqwest::Proxy::all(upstream.as_str())
      .map_err(|e| format!("构造协议代理失败: {e}"))?;
    builder = builder.proxy(proxy);
  }
  builder
    .build()
    .map_err(|e| format!("初始化协议 HTTP 客户端失败: {e}"))
}


fn extract_url_path_lower(url: &str) -> String {
  let no_frag = url.split('#').next().unwrap_or(url);
  let no_query = no_frag.split('?').next().unwrap_or(no_frag);
  no_query.trim().to_ascii_lowercase()
}

fn has_any_ext(s: &str, exts: &[&str]) -> bool {
  exts.iter().any(|ext| s.ends_with(ext))
}

const IMAGE_EXTS: &[&str] = &[
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".avif", ".heic", ".heif", ".ico",
];
const VIDEO_EXTS: &[&str] = &[".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi"];
const AUDIO_EXTS: &[&str] = &[".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus"];
const DOC_EXTS: &[&str] = &[
  ".txt", ".md", ".markdown", ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".csv",
  ".tsv", ".json", ".xml", ".yaml", ".yml", ".log", ".html", ".htm", ".py", ".rs", ".ts", ".js",
  ".tsx", ".jsx", ".css", ".sql", ".sh", ".toml", ".ini", ".conf", ".rtf",
];
const ARCHIVE_EXTS: &[&str] = &[
  ".zip", ".tar", ".gz", ".tgz", ".7z", ".rar", ".dmg", ".exe", ".apk", ".ipa",
];

pub fn classify_media_kind(url: &str, mime: Option<&str>, name: Option<&str>) -> &'static str {
  if let Some(m) = mime.map(str::trim).filter(|s| !s.is_empty()) {
    let low = m.to_ascii_lowercase();
    if low.starts_with("image/") {
      return "image";
    }
    if low.starts_with("video/") {
      return "video";
    }
    if low.starts_with("audio/") {
      return "audio";
    }
    if low.starts_with("text/")
      || low.contains("pdf")
      || low.contains("json")
      || low.contains("xml")
      || low.contains("yaml")
      || low.contains("csv")
      || low.contains("word")
      || low.contains("document")
      || low.contains("spreadsheet")
      || low.contains("excel")
      || low.contains("presentation")
      || low.contains("powerpoint")
      || low.contains("msword")
    {
      return "document";
    }
  }

  let url_low = url.trim().to_ascii_lowercase();
  if url_low.starts_with("data:image/") {
    return "image";
  }
  if url_low.starts_with("data:video/") {
    return "video";
  }
  if url_low.starts_with("data:audio/") {
    return "audio";
  }
  if url_low.starts_with("data:text/") || url_low.starts_with("data:application/pdf") {
    return "document";
  }

  let name_low = name
    .map(|s| s.trim().to_ascii_lowercase())
    .unwrap_or_default();
  let path_low = extract_url_path_lower(url);

  for cand in [name_low.as_str(), path_low.as_str()] {
    if has_any_ext(cand, IMAGE_EXTS) {
      return "image";
    }
    if has_any_ext(cand, VIDEO_EXTS) {
      return "video";
    }
    if has_any_ext(cand, AUDIO_EXTS) {
      return "audio";
    }
    if has_any_ext(cand, DOC_EXTS) {
      return "document";
    }
    if has_any_ext(cand, ARCHIVE_EXTS) {
      return "file";
    }
  }
  "file"
}

pub fn is_text_previewable(mime: Option<&str>, name: Option<&str>, url: &str) -> bool {
  if let Some(m) = mime.map(str::trim).filter(|s| !s.is_empty()) {
    let low = m.to_ascii_lowercase();
    if low.starts_with("text/")
      || low.contains("json")
      || low.contains("xml")
      || low.contains("yaml")
      || low.contains("csv")
      || low.contains("javascript")
      || low.contains("typescript")
      || low.contains("markdown")
    {
      return true;
    }
    if low.starts_with("image/")
      || low.starts_with("video/")
      || low.starts_with("audio/")
      || low.contains("pdf")
      || low.contains("zip")
    {
      return false;
    }
  }
  let name_low = name
    .map(|s| s.trim().to_ascii_lowercase())
    .unwrap_or_default();
  let path_low = extract_url_path_lower(url);
  const TEXT_EXTS: &[&str] = &[
    ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".xml", ".yaml", ".yml", ".log", ".html",
    ".htm", ".py", ".rs", ".ts", ".js", ".tsx", ".jsx", ".css", ".sql", ".sh", ".toml", ".ini",
    ".conf",
  ];
  TEXT_EXTS
    .iter()
    .any(|ext| name_low.ends_with(ext) || path_low.ends_with(ext))
}

fn looks_like_link_media_url(url: &str, name: &str) -> bool {
  let path_low = extract_url_path_lower(url);
  let name_low = name.trim().to_ascii_lowercase();
  let url_low = url.trim().to_ascii_lowercase();
  if has_any_ext(&path_low, IMAGE_EXTS)
    || has_any_ext(&path_low, VIDEO_EXTS)
    || has_any_ext(&path_low, AUDIO_EXTS)
    || has_any_ext(&path_low, DOC_EXTS)
    || has_any_ext(&path_low, ARCHIVE_EXTS)
    || has_any_ext(&name_low, IMAGE_EXTS)
    || has_any_ext(&name_low, VIDEO_EXTS)
    || has_any_ext(&name_low, AUDIO_EXTS)
    || has_any_ext(&name_low, DOC_EXTS)
    || has_any_ext(&name_low, ARCHIVE_EXTS)
  {
    return true;
  }
  url_low.contains("/download")
    || url_low.contains("response-content-disposition=attachment")
    || url_low.contains("content-disposition=attachment")
    || url_low.contains("download=1")
    || url_low.contains("download=true")
}

pub fn extract_markdown_media(text: &str) -> Vec<GroupMediaAttachment> {
  let mut out = Vec::new();
  let mut seen = std::collections::HashSet::new();
  let bytes = text.as_bytes();
  let mut i = 0usize;
  while i + 3 < bytes.len() {
    let is_image_syntax = bytes[i] == b'!' && bytes[i + 1] == b'[';
    let is_link_syntax = bytes[i] == b'[' && (i == 0 || bytes[i - 1] != b'!');
    if is_image_syntax || is_link_syntax {
      let label_start = if is_image_syntax { i + 2 } else { i + 1 };
      if let Some(close_bracket) = text[label_start..].find("](") {
        let label = text[label_start..label_start + close_bracket].trim();
        if label.contains('\n') {
          i += 1;
          continue;
        }
        let url_start = label_start + close_bracket + 2;
        if let Some(close_paren) = text[url_start..].find(')') {
          let raw_target = text[url_start..url_start + close_paren].trim();
          let url = raw_target
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_matches(['<', '>']);
          let allowed_scheme = url.starts_with("https://")
            || url.starts_with("http://")
            || (is_image_syntax && url.starts_with("data:image/"));
          let keep = allowed_scheme
            && (is_image_syntax || looks_like_link_media_url(url, label));
          if keep && seen.insert(url.to_string()) {
            let inferred_kind = classify_media_kind(url, None, if label.is_empty() { None } else { Some(label) });
            let kind = if is_image_syntax && inferred_kind == "file" {
              "image"
            } else {
              inferred_kind
            };
            out.push(GroupMediaAttachment {
              kind: kind.to_string(),
              url: url.to_string(),
              mime_type: None,
              name: if label.is_empty() { None } else { Some(label.to_string()) },
              local_path: None,
              text_preview: None,
              size_bytes: None,
              sync_blob_sha256: None,
            });
          }
          i = url_start + close_paren + 1;
          continue;
        }
      }
    }
    i += 1;
  }
  out
}

