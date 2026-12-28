use base64::prelude::*;
use tauri::{
    webview::NewWindowResponse, Manager, PhysicalPosition, PhysicalSize, Url, Webview,
    WebviewBuilder, WebviewUrl,
};

fn allowed(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            !matches!(
                host.trim_end_matches('.'),
                "tauri.localhost" | "ipc.localhost"
            ) && !(cfg!(debug_assertions)
                && matches!(host, "localhost" | "127.0.0.1")
                && url.port() == Some(1420))
        })
}

fn icon_links(home: &Url, html: &str) -> Vec<Url> {
    let doc = dom_query::Document::from(html);
    let base = doc
        .select("head base[href]")
        .attr("href")
        .and_then(|v| home.join(v.trim()).ok())
        .unwrap_or_else(|| home.clone());
    let fallback = home.join("/favicon.ico").unwrap();
    let mut urls = Vec::new();
    for link in doc.select("head link[rel][href]").iter() {
        let Some(rel) = link.attr("rel") else {
            continue;
        };
        if !rel
            .split_ascii_whitespace()
            .any(|v| v.eq_ignore_ascii_case("icon") || v.eq_ignore_ascii_case("apple-touch-icon"))
        {
            continue;
        }
        let Some(url) = link.attr("href").and_then(|v| base.join(v.trim()).ok()) else {
            continue;
        };
        if allowed(&url)
            && url.origin() == home.origin()
            && url != fallback
            && url != *home
            && !urls.contains(&url)
        {
            urls.push(url);
            if urls.len() == 2 {
                break;
            }
        }
    }
    urls.push(fallback);
    urls
}

async fn limited_body(
    mut response: reqwest::Response,
    limit: usize,
    prefix: bool,
) -> Option<Vec<u8>> {
    if !response.status().is_success() {
        return None;
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        let room = limit - body.len();
        if chunk.len() > room {
            if !prefix {
                return None;
            }
            body.extend_from_slice(&chunk[..room]);
            break;
        }
        body.extend_from_slice(&chunk);
        if prefix
            && body
                .windows(7)
                .rev()
                .take(chunk.len())
                .any(|s| s.eq_ignore_ascii_case(b"</head>"))
        {
            break;
        }
    }
    Some(body)
}

// Fetch only the origin's public homepage and its own icons. Never share admin cookies.
#[tauri::command]
pub async fn site_icon(webview: Webview, origin: String) -> Result<String, String> {
    if webview.label() != "main" {
        return Err("无效窗口".into());
    }
    let home = Url::parse(&origin)
        .ok()
        .filter(allowed)
        .filter(|url| url.origin().ascii_serialization() == origin)
        .ok_or("无效网址")?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .map_err(|_| "无法获取图标")?;
    let html = match client.get(home.clone()).send().await {
        Ok(response) => limited_body(response, 128 * 1024, true).await,
        Err(_) => None,
    }
    .unwrap_or_default();
    for url in icon_links(&home, &String::from_utf8_lossy(&html)) {
        let Ok(response) = client.get(url).send().await else {
            continue;
        };
        let Some(data) = limited_body(response, 512 * 1024, false).await else {
            continue;
        };
        let mime = if data.starts_with(b"\x89PNG") {
            "png"
        } else if data.starts_with(b"\x00\x00\x01\x00") {
            "x-icon"
        } else if data.starts_with(b"\xff\xd8\xff") {
            "jpeg"
        } else if data.starts_with(b"GIF8") {
            "gif"
        } else if data.get(8..12) == Some(b"WEBP") {
            "webp"
        } else if String::from_utf8_lossy(&data[..data.len().min(1024)]).contains("<svg") {
            "svg+xml"
        } else {
            continue;
        };
        return Ok(format!(
            "data:image/{mime};base64,{}",
            BASE64_STANDARD.encode(data)
        ));
    }
    Err("未找到网站图标".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn icons_are_same_origin_and_fall_back_to_root() {
        let home = Url::parse("https://example.com/").unwrap();
        let html = r#"<head><base href="/app/">
            <link rel="icon" href="//cdn.example.com/a.png">
            <link rel="icon" href="https://user@example.com/secret">
            <link rel="shortcut ICON" href="logo.png">
            <link rel="apple-touch-icon" href="/ios.png"></head>"#;
        assert_eq!(
            icon_links(&home, html),
            vec![
                home.join("app/logo.png").unwrap(),
                home.join("ios.png").unwrap(),
                home.join("favicon.ico").unwrap()
            ]
        );
    }
}

// Only the trusted shell can create or control the single remote pane.
// Remote pages have no ACL capabilities and never receive the admin cookie jar.
#[tauri::command]
pub async fn site_action(
    webview: Webview,
    action: String,
    address: Option<String>,
    top: Option<u32>,
) -> Result<String, String> {
    if webview.label() != "main" {
        return Err("无效窗口".into());
    }
    let error = |e: tauri::Error| e.to_string();
    let url = || {
        address
            .as_deref()
            .and_then(|s| Url::parse(s).ok())
            .filter(allowed)
            .ok_or("无效网址")
    };
    let window = webview.window();
    let bounds = || -> tauri::Result<_> {
        let size = window.inner_size()?;
        let y = top.unwrap_or(40).max(1);
        Ok((
            PhysicalPosition::new(0, y as i32),
            PhysicalSize::new(size.width.max(1), size.height.saturating_sub(y).max(1)),
        ))
    };
    let existing = webview.get_webview("site");
    match action.as_str() {
        "browser" => open::that_detached(url()?.as_str()).map_err(|e| e.to_string())?,
        "open" => {
            let target = url()?;
            if let Some(site) = existing {
                site.close().map_err(error)?;
            }
            let (position, size) = bounds().map_err(error)?;
            let builder = WebviewBuilder::new("site", WebviewUrl::External(target))
                .on_navigation(allowed)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false);
            window.add_child(builder, position, size).map_err(error)?;
        }
        _ => {
            let Some(site) = existing else {
                return Ok(String::new());
            };
            match action.as_str() {
                "close" => site.close(),
                "reload" => site.reload(),
                "back" => site.eval("history.back()"),
                "origin" => {
                    return site
                        .url()
                        .map(|u| u.origin().ascii_serialization())
                        .map_err(error)
                }
                "resize" => {
                    let (pos, size) = bounds().map_err(error)?;
                    site.set_bounds(tauri::Rect {
                        position: pos.into(),
                        size: size.into(),
                    })
                }
                _ => return Err("无效操作".into()),
            }
            .map_err(error)?;
        }
    }
    Ok(String::new())
}
