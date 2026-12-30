//! «Hent nøkkel fra Garmin»: åpner Garmin Connect sin side for personlig API-nøkkel i et
//! eget vindu, og fanger nøkkelen når den vises eller kopieres, så brukeren slipper å
//! kopiere og lime inn selv.
//!
//! Sikkerhet: Garmin-vinduet har ingen tilgang til appens kommandoer (det står ikke i
//! capabilities/default.json). Et lite skript i vinduet ser etter nøkkelen og «navigerer»
//! til https://helsegraf.invalid/nokkel#<nøkkel>. Den navigeringen stoppes her i Rust før
//! den forlater maskinen, og nøkkelen sendes til hovedvinduet, som logger inn med den.

use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "garmin";
const PAGE: &str = "https://connect.garmin.com/app/settings/personalApiToken";
const CATCH_HOST: &str = "helsegraf.invalid";

/// Kjøres på hver side i Garmin-vinduet, men gjør bare noe på `page` sin vertsmaskin.
fn script(page: &Url) -> String {
    format!(
        r#"(() => {{
  if (location.hostname !== {host:?}) return;
  // Personlige API-nøkler er lange strenger av base64-tegn og punktum.
  const KEY = /^[A-Za-z0-9+\/_.=-]{{100,400}}$/;
  const sent = new Set();
  const send = (v) => {{
    v = (v || "").trim();
    if (!KEY.test(v) || sent.has(v)) return;
    sent.add(v);
    location.href = "https://{catch}/nokkel#" + encodeURIComponent(v);
  }};
  // 1) Garmin-siden kopierer nøkkelen (knappen «Copy»).
  const cb = navigator.clipboard;
  if (cb && cb.writeText) {{
    const orig = cb.writeText.bind(cb);
    cb.writeText = (t) => {{ send(t); return orig(t); }};
  }}
  document.addEventListener("copy", () => send(String(document.getSelection() || "")));
  // 2) Nøkkelen vises på siden (i et synlig felt eller som tekst).
  const scan = () => {{
    for (const el of document.querySelectorAll("input:not([type=hidden]), textarea")) send(el.value);
    for (const el of document.querySelectorAll("code, pre, p, span, div")) {{
      if (el.childElementCount === 0) send(el.textContent);
    }}
  }};
  new MutationObserver(() => {{ clearTimeout(window.__ggScan); window.__ggScan = setTimeout(scan, 300); }})
    .observe(document, {{ subtree: true, childList: true, characterData: true }});
}})();"#,
        host = page.host_str().unwrap_or(""),
        catch = CATCH_HOST,
    )
}

/// Siden som åpnes. `GG_GARMIN_KEY_URL` bytter den ut under utvikling (en lokal testside).
fn page() -> Url {
    std::env::var("GG_GARMIN_KEY_URL")
        .ok()
        .and_then(|u| u.parse().ok())
        .unwrap_or_else(|| PAGE.parse().unwrap())
}

pub fn open(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return w.set_focus().map_err(|e| e.to_string());
    }
    let page = page();
    let handle = app.clone();
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(page.clone()))
        .title(format!("Garmin Connect – {}", page.host_str().unwrap_or("")))
        .inner_size(1000.0, 800.0)
        .initialization_script(&script(&page))
        .on_navigation(move |url| {
            if url.host_str() != Some(CATCH_HOST) {
                return true;
            }
            let key = url.fragment().map(|f| percent_decode(f)).unwrap_or_default();
            if !key.is_empty() {
                let _ = handle.emit_to("main", "garmin-key", key);
            }
            false // Ingen trafikk til helsegraf.invalid; Garmin-siden blir stående.
        })
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn close(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.close();
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    #[test]
    fn dekoder_nokkel() {
        assert_eq!(super::percent_decode("ab%2Bc%2Fd.e_f-g%3D"), "ab+c/d.e_f-g=");
        assert_eq!(super::percent_decode("abc%2"), "abc%2");
    }
}
