use crate::api::DEFAULT_SERVER_URL;

pub struct CallbackSuccessData<'a> {
    pub endpoint: &'a str,
    pub display_name: &'a str,
    pub email: &'a str,
    pub device_name: &'a str,
    pub credentials_path: &'a str,
    pub server_url: &'a str,
}

pub struct CallbackFailureData<'a> {
    pub endpoint: &'a str,
    pub server_url: &'a str,
}

pub fn escape_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn sanitize_home_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        escape_html(trimmed)
    } else {
        DEFAULT_SERVER_URL.to_string()
    }
}

fn avatar_initial(display_name: &str, email: &str) -> String {
    let ch = display_name
        .trim()
        .chars()
        .next()
        .or_else(|| email.trim().chars().next())
        .unwrap_or('S');
    escape_html(&ch.to_uppercase().to_string())
}

const CALLBACK_CSS: &str = r#"
:root {
  --background: oklch(99% 0 0);
  --foreground: oklch(15% 0 0);
  --card: oklch(97% 0 0);
  --muted-foreground: oklch(50% 0 0);
  --border: oklch(15% 0 0 / 0.07);
  --border-strong: oklch(15% 0 0 / 0.13);
  --emblem-coral: #E85D3F;
  --emblem-success: #16A34A;
  --focus-ring-color: color-mix(in oklab, var(--foreground) 25%, transparent);
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", "Helvetica Neue", sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", monospace;
  --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
  --dur-feedback: 150ms;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --background: #0B0C0F;
    --foreground: oklch(96% 0 0);
    --card: #14161C;
    --muted-foreground: oklch(64% 0 0);
    --border: rgb(255 255 255 / 0.08);
    --border-strong: rgb(255 255 255 / 0.15);
    --emblem-coral: #FF7B6D;
    --emblem-success: #4ADE80;
    --focus-ring-color: color-mix(in oklab, var(--foreground) 25%, transparent);
  }
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0; padding: 0; min-height: 100%;
  font-family: var(--font-sans);
  font-feature-settings: "cv05" 1;
  background-color: var(--background);
  color: var(--foreground);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
.tabular-nums { font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1, "cv05" 1; }
.sw-callback-shell ::selection { background: rgba(232, 93, 63, 0.2); color: var(--foreground); }
.sw-logo-dark { display: none; }
.sw-logo-light { display: block; }
@media (prefers-color-scheme: dark) {
  .sw-logo-light { display: none; }
  .sw-logo-dark { display: block; }
}
@keyframes sw-cb-route-draw { from { stroke-dashoffset: 100; } to { stroke-dashoffset: 0; } }
@keyframes sw-cb-seal-pop { from { opacity: 0; transform: scale(0.72); } to { opacity: 1; transform: scale(1); } }
@keyframes sw-cb-arrive-ring { 0% { opacity: 0.72; transform: scale(0.92); } 100% { opacity: 0; transform: scale(1.42); } }
.sw-callback-shell {
  position: relative; min-height: 100dvh; width: 100%; overflow-x: hidden;
  background-color: var(--background); color: var(--foreground);
  display: flex; flex-direction: column;
}
.sw-cb-ambient-glow {
  position: absolute; left: 50%; top: 38%; transform: translate(-50%, -50%);
  width: min(560px, 96vw); height: min(560px, 96vw); border-radius: 9999px; pointer-events: none;
  background: radial-gradient(circle, rgba(232, 93, 63, 0.085) 0%, rgba(232, 93, 63, 0.02) 44%, transparent 70%);
  filter: blur(24px);
}
@media (prefers-color-scheme: dark) {
  .sw-cb-ambient-glow {
    background: radial-gradient(circle, rgba(232, 93, 63, 0.14) 0%, rgba(232, 93, 63, 0.03) 45%, transparent 72%);
  }
}
.sw-cb-header {
  position: relative; z-index: 2; width: 100%; max-width: 720px; margin: 0 auto;
  padding: 28px 24px 0; display: flex; align-items: center; justify-content: space-between; gap: 16px;
}
.sw-cb-endpoint {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
  border-radius: 9999px; border: 1px solid var(--border); background-color: var(--card);
  font-family: var(--font-mono); font-size: 11.5px; color: var(--muted-foreground); letter-spacing: -0.01em;
}
.sw-cb-endpoint svg { width: 12px; height: 12px; flex-shrink: 0; opacity: 0.78; }
.sw-cb-endpoint[data-state="failed"] { border-color: rgba(232, 93, 63, 0.24); color: var(--emblem-coral); }
.sw-cb-endpoint[data-state="failed"] svg { opacity: 1; }
.sw-cb-stage {
  position: relative; z-index: 2; width: 100%; max-width: 556px; margin: auto;
  padding: 36px 24px 56px; display: flex; flex-direction: column; align-items: center; text-align: center;
}
.sw-cb-crosshair { position: absolute; width: 10px; height: 10px; color: var(--foreground); opacity: 0.16; pointer-events: none; }
.sw-cb-crosshair--tl { top: 12px; left: 20px; }
.sw-cb-crosshair--tr { top: 12px; right: 20px; }
.sw-cb-crosshair--bl { bottom: 16px; left: 20px; }
.sw-cb-crosshair--br { bottom: 16px; right: 20px; }
.sw-cb-diagram { width: 100%; max-width: 344px; height: auto; display: block; margin-bottom: 26px; overflow: visible; }
.sw-cb-node-bg { fill: var(--card); stroke: var(--border-strong); stroke-width: 1.1; }
.sw-cb-pin-body { fill: #1A1B1E; }
@media (prefers-color-scheme: dark) { .sw-cb-pin-body { fill: #FFFFFF; } }
.sw-cb-route-base { fill: none; stroke: var(--border-strong); stroke-width: 1.5; stroke-dasharray: 3.5 5; stroke-linecap: round; }
.sw-cb-route-active {
  fill: none; stroke: #E85D3F; stroke-width: 2.1; stroke-linecap: round;
  stroke-dasharray: 100; stroke-dashoffset: 0; animation: sw-cb-route-draw 760ms var(--ease-out) both;
}
.sw-cb-seal-group { transform-box: fill-box; transform-origin: center; animation: sw-cb-seal-pop 380ms var(--ease-out) 300ms both; }
.sw-cb-arrive-ring {
  fill: none; stroke: #E85D3F; stroke-width: 1.25; transform-box: fill-box; transform-origin: center;
  opacity: 0; animation: sw-cb-arrive-ring 900ms var(--ease-out) 420ms 1 both;
}
.sw-cb-heading { margin: 0; font-size: 30px; font-weight: 600; letter-spacing: -0.026em; line-height: 1.18; color: var(--foreground); text-wrap: balance; }
@media (max-width: 480px) { .sw-cb-heading { font-size: 25px; } }
.sw-cb-sub { margin: 11px 0 0; max-width: 36ch; font-size: 14.5px; line-height: 1.6; color: var(--muted-foreground); text-wrap: pretty; }
.sw-cb-dossier {
  margin-top: 30px; width: 100%; border-radius: 18px; border: 1px solid var(--border-strong);
  background-color: var(--card); text-align: left; overflow: hidden;
}
.sw-cb-dossier-identity { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
.sw-account-meta { min-width: 0; flex: 1; }
.sw-account-name { margin: 0; font-size: 13.5px; font-weight: 500; line-height: 1.35; color: var(--foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sw-account-email { margin: 1px 0 0; font-size: 12px; line-height: 1.35; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sw-cb-verified-seal {
  margin-left: auto; width: 26px; height: 26px; border-radius: 9999px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: rgb(22 163 74 / 0.10); border: 1px solid rgb(22 163 74 / 0.22); color: #15803D;
}
@media (prefers-color-scheme: dark) {
  .sw-cb-verified-seal {
    background: rgb(74 222 128 / 0.12); border-color: rgb(74 222 128 / 0.26); color: #4ADE80;
  }
}
.sw-cb-rows { border-top: 1px solid var(--border); }
.sw-cb-row {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 12px 16px; min-height: 44px;
}
.sw-cb-row + .sw-cb-row { border-top: 1px solid var(--border); }
.sw-cb-row--path { flex-direction: column; align-items: stretch; gap: 7px; padding: 12px 16px 14px; }
.sw-cb-row-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sw-cb-row-label { font-size: 12px; color: var(--muted-foreground); line-height: 1.35; white-space: nowrap; flex-shrink: 0; }
.sw-cb-row-val {
  font-family: var(--font-mono); font-size: 12.5px; font-weight: 500; color: var(--foreground);
  line-height: 1.4; text-align: right; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sw-cb-path-line {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 7px 8px 7px 11px; border-radius: 11px;
  border: 1px solid var(--border); background-color: var(--background);
}
@media (prefers-color-scheme: dark) {
  .sw-cb-path-line { background-color: rgb(255 255 255 / 0.03); border-color: rgb(255 255 255 / 0.08); }
}
.sw-cb-path-code {
  font-family: var(--font-mono); font-size: 12px; font-weight: 500; color: var(--foreground);
  line-height: 1.5; word-break: break-all; min-width: 0; flex: 1;
}
.sw-cmd-box {
  margin-top: 28px; width: 100%; max-width: 360px; text-align: left;
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  border-radius: 16px; border: 1px solid var(--border); background-color: var(--card); padding: 8px 8px 8px 14px;
}
.sw-cmd-code { font-family: var(--font-mono); font-size: 13px; font-weight: 500; color: var(--foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sw-cmd-prompt { color: var(--muted-foreground); margin-right: 7px; user-select: none; }
.sw-cb-actions { margin-top: 24px; display: flex; align-items: center; justify-content: center; width: 100%; }
.sw-home-cta {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  height: 40px; padding: 0 22px; border-radius: 9999px; text-decoration: none;
  font-family: var(--font-sans); font-size: 13.5px; font-weight: 500; user-select: none; cursor: pointer;
  border: 1px solid oklch(15% 0 0 / 0.14); background-color: var(--background); color: var(--foreground);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: background-color var(--dur-feedback) var(--ease-out), border-color var(--dur-feedback) var(--ease-out), transform 120ms var(--ease-out);
}
.sw-home-cta:hover { background-color: var(--card); border-color: oklch(15% 0 0 / 0.24); }
.sw-home-cta:active { transform: scale(0.97); }
.sw-home-cta:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--background), 0 0 0 4px var(--focus-ring-color); }
.sw-home-cta svg { width: 14px; height: 14px; transition: transform 160ms var(--ease-out); opacity: 0.72; }
.sw-home-cta:hover svg { transform: translateX(2.5px); opacity: 1; }
@media (prefers-color-scheme: dark) {
  .sw-home-cta {
    border-color: rgb(255 255 255 / 0.16); background-color: rgb(255 255 255 / 0.07);
    color: var(--foreground); box-shadow: none;
  }
  .sw-home-cta:hover { background-color: rgb(255 255 255 / 0.13); border-color: rgb(255 255 255 / 0.28); }
}
.sw-copy-btn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; padding: 0; border-radius: 9999px; user-select: none; cursor: pointer; flex-shrink: 0;
  border: 1px solid oklch(15% 0 0 / 0.10); background: oklch(99% 0 0 / 0.9);
  color: oklch(15% 0 0 / 0.75); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: background-color 150ms var(--ease-out), border-color 150ms var(--ease-out), color 150ms var(--ease-out), transform 120ms var(--ease-out);
}
.sw-copy-btn:hover { background: var(--background); border-color: oklch(15% 0 0 / 0.22); color: var(--foreground); }
.sw-copy-btn:active { transform: scale(0.94); }
.sw-copy-btn:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--background), 0 0 0 4px var(--focus-ring-color); }
.sw-copy-btn[data-copied="true"] {
  background: rgb(16 185 129 / 0.11); border-color: rgb(5 150 105 / 0.25); color: #047857; box-shadow: none;
}
@media (prefers-color-scheme: dark) {
  .sw-copy-btn {
    border-color: rgb(255 255 255 / 0.15); background: rgb(255 255 255 / 0.08);
    color: #E4E4E7; box-shadow: none;
  }
  .sw-copy-btn:hover { background: rgb(255 255 255 / 0.15); border-color: rgb(255 255 255 / 0.28); color: #FFFFFF; }
  .sw-copy-btn[data-copied="true"] {
    background: rgb(52 211 153 / 0.15); border-color: rgb(52 211 153 / 0.32); color: #6EE7B7;
  }
}
.sw-copy-icons { position: relative; display: inline-flex; width: 14px; height: 14px; align-items: center; justify-content: center; flex-shrink: 0; }
.sw-copy-icons svg {
  position: absolute; inset: 0; width: 14px; height: 14px;
  transition: opacity 160ms var(--ease-out), transform 160ms var(--ease-out), filter 160ms var(--ease-out);
}
.sw-copy-icon-idle { opacity: 1; transform: scale(1); filter: blur(0); }
.sw-copy-icon-done { opacity: 0; transform: scale(0.55); filter: blur(2px); }
.sw-copy-btn[data-copied="true"] .sw-copy-icon-idle { opacity: 0; transform: scale(0.55); filter: blur(2px); }
.sw-copy-btn[data-copied="true"] .sw-copy-icon-done { opacity: 1; transform: scale(1); filter: blur(0); }
@media (prefers-reduced-motion: reduce) {
  .sw-cb-route-active, .sw-cb-seal-group, .sw-cb-arrive-ring { animation: none; }
  .sw-cb-arrive-ring { opacity: 0; }
  .sw-copy-btn, .sw-copy-icons svg, .sw-home-cta, .sw-home-cta svg { transition: none; }
}
"#;

const HEADER_LOGOS: &str = r##"<div>
<svg class="sw-logo-light" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 248 96" width="119" height="46" role="img" aria-label="SpotWay 标点旅行">
  <defs><mask id="sw_logo_cb_light" maskUnits="userSpaceOnUse" x="-90" y="-130" width="180" height="210"><rect x="-90" y="-130" width="180" height="210" fill="#FFFFFF"/><circle cx="0" cy="-48" r="26.5" fill="#000000"/><path d="M -12,-24.5 C -28,-16 -32,-3 -19,6 C -9,13 6,12 3.5,19 C 1,25 -19,23 -47,29 L -22,55 C -1,41 23,35 23,16 C 23,-2 1,-4 -9,-12 C -15,-16.8 -8,-23 0,-23.5 Z" fill="#000000"/></mask></defs>
  <g transform="translate(39, 62) scale(0.54)"><g mask="url(#sw_logo_cb_light)"><path d="M -59.5,-22.5 A 64.5,64.5 0 1,1 59.5,-22.5 C 46,10 21,37 6,53.5 Q 0,59.5 -6,53.5 C -21,37 -46,10 -59.5,-22.5 Z" fill="#1A1B1E"/></g><circle cx="0" cy="-48" r="15.2" fill="#E85D3F"/></g>
  <g transform="translate(86, 45)"><text x="0" y="4" font-family="'SF Pro Rounded','Avenir Next','Helvetica Neue',-apple-system,BlinkMacSystemFont,sans-serif" font-size="37" font-weight="700" letter-spacing="0.4" fill="#1A1B1E">Spot<tspan fill="#E85D3F">Way</tspan></text><text x="1.5" y="33.5" font-family="'PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',sans-serif" font-size="18.5" font-weight="600" letter-spacing="4.2" fill="#3F3F46">标点旅行</text><line x1="98" y1="27.5" x2="148" y2="27.5" stroke="#C4C4CC" stroke-width="1.6" stroke-linecap="round"/><circle cx="154.5" cy="27.5" r="3.2" fill="#E85D3F"/></g>
</svg>
<svg class="sw-logo-dark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 248 96" width="119" height="46" role="img" aria-label="SpotWay 标点旅行">
  <defs><mask id="sw_logo_cb_dark" maskUnits="userSpaceOnUse" x="-90" y="-130" width="180" height="210"><rect x="-90" y="-130" width="180" height="210" fill="#FFFFFF"/><circle cx="0" cy="-48" r="26.5" fill="#000000"/><path d="M -12,-24.5 C -28,-16 -32,-3 -19,6 C -9,13 6,12 3.5,19 C 1,25 -19,23 -47,29 L -22,55 C -1,41 23,35 23,16 C 23,-2 1,-4 -9,-12 C -15,-16.8 -8,-23 0,-23.5 Z" fill="#000000"/></mask></defs>
  <g transform="translate(39, 62) scale(0.54)"><g mask="url(#sw_logo_cb_dark)"><path d="M -59.5,-22.5 A 64.5,64.5 0 1,1 59.5,-22.5 C 46,10 21,37 6,53.5 Q 0,59.5 -6,53.5 C -21,37 -46,10 -59.5,-22.5 Z" fill="#FFFFFF"/></g><circle cx="0" cy="-48" r="15.2" fill="#E85D3F"/></g>
  <g transform="translate(86, 45)"><text x="0" y="4" font-family="'SF Pro Rounded','Avenir Next','Helvetica Neue',-apple-system,BlinkMacSystemFont,sans-serif" font-size="37" font-weight="700" letter-spacing="0.4" fill="#FFFFFF">Spot<tspan fill="#E85D3F">Way</tspan></text><text x="1.5" y="33.5" font-family="'PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',sans-serif" font-size="18.5" font-weight="600" letter-spacing="4.2" fill="#D4D4D8">标点旅行</text><line x1="98" y1="27.5" x2="148" y2="27.5" stroke="#52525B" stroke-width="1.6" stroke-linecap="round"/><circle cx="154.5" cy="27.5" r="3.2" fill="#E85D3F"/></g>
</svg>
</div>"##;

const COPY_BTN_SCRIPT: &str = r#"<script>(function(){document.querySelectorAll("[data-copy-target]").forEach(function(b){var t;b.addEventListener("click",function(){var el=document.getElementById(b.getAttribute("data-copy-target")||"");var val=el?(el.textContent||"").trim():(b.getAttribute("data-copy-text")||"");if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(val).catch(function(){});}b.setAttribute("data-copied","true");b.setAttribute("aria-label","已复制");b.setAttribute("title","已复制");clearTimeout(t);t=setTimeout(function(){b.setAttribute("data-copied","false");b.setAttribute("aria-label","复制");b.setAttribute("title","复制");},1800);});});})();</script>"#;

fn wrap_shell(
    title: &str,
    state_attr: &str,
    endpoint: &str,
    server_url: &str,
    section_html: &str,
    script_html: &str,
) -> String {
    let ep = escape_html(endpoint);
    let home = sanitize_home_url(server_url);
    let ep_icon = if state_attr == "failed" {
        r#"<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>"#
    } else {
        r#"<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>"#
    };
    format!(
        r#"<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{title}</title>
<style>{CALLBACK_CSS}</style>
</head>
<body>
<div class="sw-callback-shell">
  <div class="sw-cb-ambient-glow" aria-hidden="true"></div>
  <header class="sw-cb-header">
    {HEADER_LOGOS}
    <span class="sw-cb-endpoint tabular-nums" data-state="{state_attr}">
      {ep_icon}
      <span>{ep}</span>
    </span>
  </header>
  <main class="sw-cb-stage">
    <svg class="sw-cb-crosshair sw-cb-crosshair--tl" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1V9M1 5H9" stroke="currentColor" stroke-width="1" stroke-linecap="round"/></svg>
    <svg class="sw-cb-crosshair sw-cb-crosshair--tr" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1V9M1 5H9" stroke="currentColor" stroke-width="1" stroke-linecap="round"/></svg>
    <svg class="sw-cb-crosshair sw-cb-crosshair--bl" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1V9M1 5H9" stroke="currentColor" stroke-width="1" stroke-linecap="round"/></svg>
    <svg class="sw-cb-crosshair sw-cb-crosshair--br" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1V9M1 5H9" stroke="currentColor" stroke-width="1" stroke-linecap="round"/></svg>
    {section_html}
    <div class="sw-cb-actions">
      <a href="{home}" class="sw-home-cta">
        <span>前往标点旅行</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
      </a>
    </div>
  </main>
</div>
{script_html}
</body>
</html>"#
    )
}

pub fn render_success_page(data: &CallbackSuccessData<'_>) -> String {
    let display_name = escape_html(data.display_name);
    let email = escape_html(data.email);
    let device_name = escape_html(data.device_name);
    let creds_path = escape_html(data.credentials_path);
    let initial = avatar_initial(data.display_name, data.email);

    let section = format!(
        r##"<section style="width:100%;display:flex;flex-direction:column;align-items:center;" aria-labelledby="sw_cb_heading">
  <svg class="sw-cb-diagram" viewBox="0 0 360 92" fill="none" aria-hidden="true">
    <defs><mask id="sw_cb_pin_mask" maskUnits="userSpaceOnUse" x="-90" y="-130" width="180" height="210"><rect x="-90" y="-130" width="180" height="210" fill="#FFFFFF"/><circle cx="0" cy="-48" r="26.5" fill="#000000"/><path d="M -12,-24.5 C -28,-16 -32,-3 -19,6 C -9,13 6,12 3.5,19 C 1,25 -19,23 -47,29 L -22,55 C -1,41 23,35 23,16 C 23,-2 1,-4 -9,-12 C -15,-16.8 -8,-23 0,-23.5 Z" fill="#000000"/></mask></defs>
    <path d="M 86 46 C 138 14, 222 78, 274 46" class="sw-cb-route-base"/>
    <path d="M 86 46 C 138 14, 222 78, 274 46" pathLength="100" class="sw-cb-route-active"/>
    <rect x="26" y="20" width="52" height="52" rx="16" class="sw-cb-node-bg"/>
    <g transform="translate(52, 51) scale(0.165)"><g mask="url(#sw_cb_pin_mask)"><path d="M -59.5,-22.5 A 64.5,64.5 0 1,1 59.5,-22.5 C 46,10 21,37 6,53.5 Q 0,59.5 -6,53.5 C -21,37 -46,10 -59.5,-22.5 Z" class="sw-cb-pin-body"/></g><circle cx="0" cy="-48" r="15.2" fill="#E85D3F"/></g>
    <g transform="translate(180, 46)"><g class="sw-cb-seal-group"><circle cx="0" cy="0" r="14" fill="var(--background)"/><circle cx="0" cy="0" r="11.5" fill="var(--emblem-success)"/><path d="M -4.2 0.2 L -1.2 3.2 L 4.6 -2.8" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g></g>
    <rect x="282" y="20" width="52" height="52" rx="16" class="sw-cb-arrive-ring"/>
    <rect x="282" y="20" width="52" height="52" rx="16" class="sw-cb-node-bg"/>
    <g transform="translate(296, 34)"><polyline points="4 17 10 11 4 5" stroke="var(--foreground)" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" fill="none"/><line x1="12" y1="19" x2="20" y2="19" stroke="#E85D3F" stroke-width="2.2" stroke-linecap="round"/></g>
  </svg>
  <h1 id="sw_cb_heading" class="sw-cb-heading">SpotWay CLI 已登录</h1>
  <p class="sw-cb-sub">现在可以关闭此页面，返回终端。</p>
  <div class="sw-cb-dossier" aria-label="本次连接回执">
    <div class="sw-cb-dossier-identity">
      <svg width="38" height="38" viewBox="0 0 40 40" fill="none" aria-hidden="true" style="flex-shrink:0;">
        <defs><clipPath id="sw_av_cb_clip"><circle cx="20" cy="20" r="17.8"/></clipPath><linearGradient id="sw_av_cb_bg" x1="20" y1="2" x2="20" y2="38" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#FBF7F2"/><stop offset="100%" stop-color="#EFE7DC"/></linearGradient></defs>
        <g clip-path="url(#sw_av_cb_clip)"><rect x="0" y="0" width="40" height="40" fill="url(#sw_av_cb_bg)"/><text x="20" y="20.6" text-anchor="middle" dominant-baseline="central" font-family="'PingFang SC','Hiragino Sans GB','Noto Sans SC',-apple-system,sans-serif" font-size="16" font-weight="600" fill="#1A1B1E">{initial}</text></g>
        <circle cx="20" cy="20" r="18.35" stroke="var(--background)" stroke-width="1.5"/>
        <circle cx="20" cy="20" r="19.3" stroke="#E85D3F" stroke-width="1.15"/>
      </svg>
      <div class="sw-account-meta">
        <p class="sw-account-name">{display_name}</p>
        <p class="sw-account-email">{email}</p>
      </div>
      <span class="sw-cb-verified-seal" role="img" aria-label="授权已生效" title="授权已生效">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>
      </span>
    </div>
    <div class="sw-cb-rows">
      <div class="sw-cb-row">
        <span class="sw-cb-row-label">已授权终端</span>
        <span class="sw-cb-row-val">{device_name}</span>
      </div>
      <div class="sw-cb-row sw-cb-row--path">
        <div class="sw-cb-row-head">
          <span class="sw-cb-row-label">凭据保存至</span>
        </div>
        <div class="sw-cb-path-line">
          <code id="sw-cb-creds-path" class="sw-cb-path-code" title="{creds_path}">{creds_path}</code>
          <button type="button" class="sw-copy-btn" data-copy-target="sw-cb-creds-path" data-copied="false" aria-label="复制" title="复制">
            <span class="sw-copy-icons" aria-hidden="true">
              <svg class="sw-copy-icon-idle" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
              <svg class="sw-copy-icon-done" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
            </span>
          </button>
        </div>
      </div>
    </div>
  </div>
</section>"##
    );

    wrap_shell(
        "SpotWay CLI 已登录 — 标点旅行",
        "success",
        data.endpoint,
        data.server_url,
        &section,
        COPY_BTN_SCRIPT,
    )
}

pub fn render_failure_page(data: &CallbackFailureData<'_>) -> String {
    let section = r##"<section style="width:100%;display:flex;flex-direction:column;align-items:center;" aria-labelledby="sw_cb_fail_heading">
  <svg class="sw-cb-diagram" viewBox="0 0 360 92" fill="none" aria-hidden="true">
    <defs><mask id="sw_cb_pin_mask_fail" maskUnits="userSpaceOnUse" x="-90" y="-130" width="180" height="210"><rect x="-90" y="-130" width="180" height="210" fill="#FFFFFF"/><circle cx="0" cy="-48" r="26.5" fill="#000000"/><path d="M -12,-24.5 C -28,-16 -32,-3 -19,6 C -9,13 6,12 3.5,19 C 1,25 -19,23 -47,29 L -22,55 C -1,41 23,35 23,16 C 23,-2 1,-4 -9,-12 C -15,-16.8 -8,-23 0,-23.5 Z" fill="#000000"/></mask></defs>
    <path d="M 86 46 C 122 24, 148 34, 162 42" class="sw-cb-route-base"/>
    <path d="M 198 50 C 216 58, 240 66, 274 46" class="sw-cb-route-base"/>
    <rect x="26" y="20" width="52" height="52" rx="16" class="sw-cb-node-bg"/>
    <g transform="translate(52, 51) scale(0.165)"><g mask="url(#sw_cb_pin_mask_fail)"><path d="M -59.5,-22.5 A 64.5,64.5 0 1,1 59.5,-22.5 C 46,10 21,37 6,53.5 Q 0,59.5 -6,53.5 C -21,37 -46,10 -59.5,-22.5 Z" class="sw-cb-pin-body"/></g><circle cx="0" cy="-48" r="15.2" fill="#E85D3F"/></g>
    <g transform="translate(180, 46)"><g class="sw-cb-seal-group"><circle cx="0" cy="0" r="14" fill="var(--background)"/><circle cx="0" cy="0" r="11.5" fill="var(--emblem-coral)"/><path d="M -3.6 -3.6 L 3.6 3.6 M 3.6 -3.6 L -3.6 3.6" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/></g></g>
    <rect x="282" y="20" width="52" height="52" rx="16" class="sw-cb-node-bg"/>
    <g transform="translate(296, 34)" opacity="0.55"><polyline points="4 17 10 11 4 5" stroke="var(--foreground)" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" fill="none"/><line x1="12" y1="19" x2="20" y2="19" stroke="var(--muted-foreground)" stroke-width="2.2" stroke-linecap="round"/></g>
  </svg>
  <h1 id="sw_cb_fail_heading" class="sw-cb-heading">本地授权未完成</h1>
  <p class="sw-cb-sub">未能完成本次登录，请返回终端重新发起。</p>
  <div class="sw-cmd-box" aria-label="终端登录命令">
    <code class="sw-cmd-code"><span class="sw-cmd-prompt">$</span><span id="sw-cb-retry-cmd">spotway auth login</span></code>
    <button id="btn-cb-copy-cmd" type="button" class="sw-copy-btn" data-copy-target="sw-cb-retry-cmd" data-copied="false" aria-label="复制" title="复制">
      <span class="sw-copy-icons" aria-hidden="true">
        <svg class="sw-copy-icon-idle" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
        <svg class="sw-copy-icon-done" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
      </span>
    </button>
  </div>
</section>"##;

    wrap_shell(
        "本地授权未完成 — 标点旅行",
        "failed",
        data.endpoint,
        data.server_url,
        section,
        COPY_BTN_SCRIPT,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_success_receipt_with_strict_xss_escaping() {
        let html = render_success_page(&CallbackSuccessData {
            endpoint: "127.0.0.1:54321",
            display_name: "<script>alert(1)</script>",
            email: "linyu@spotway.app",
            device_name: "Mac\"Book&<Pro>",
            credentials_path: "~/.config/spotway/credentials.json",
            server_url: "javascript:alert(1)",
        });
        assert!(html.contains("SpotWay CLI 已登录"));
        assert!(html.contains("现在可以关闭此页面，返回终端。"));
        assert!(html.contains("已授权终端"));
        assert!(html.contains("凭据保存至"));
        assert!(html.contains("prefers-color-scheme: dark"));
        assert!(!html.contains("<script>alert(1)</script>"));
        assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(html.contains("Mac&quot;Book&amp;&lt;Pro&gt;"));
        assert!(!html.contains("javascript:alert(1)"));
        assert!(html.contains(r#"href="https://spotway.app""#));
    }

    #[test]
    fn renders_failure_receipt_with_retry_command_and_copy() {
        let html = render_failure_page(&CallbackFailureData {
            endpoint: "127.0.0.1:54321",
            server_url: "https://spotway.app",
        });
        assert!(html.contains("本地授权未完成"));
        assert!(html.contains("未能完成本次登录，请返回终端重新发起。"));
        assert!(html.contains("spotway auth login"));
        assert!(html.contains("复制"));
        assert!(html.contains("前往标点旅行"));
    }
}
