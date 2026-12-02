# SpotWay（踩点）品牌资产套件（L2-1 曜石黑单点定稿版）

## 品牌色值规范

| 角色 | 浅色模式 | 深色模式 | 用途 |
|---|---|---|---|
| 主色（曜石黑） | `#1A1B1E` | `#FFFFFF` | 定位针主体、`SpotWay` 主字标、App 图标底色 |
| 品牌唯一色点（暖珊瑚） | `#E85D3F` | `#E85D3F` | 定位针核心原点、强调点缀（如按钮主色/激活态） |
| 胶囊底色 | `#F0F0F2` | `rgba(255, 255, 255, 0.14)` | 中文「踩点」胶囊背景 |
| 胶囊文字 | `#3F3F46` | `#E4E4E7` | 中文「踩点」胶囊文字 |

## 文件清单

| 文件 | 用途 |
|---|---|
| `logo-horizontal-light.svg` / `logo-horizontal-light@2x.png` | 网站浅色顶栏主标（L2-1，透明背景） |
| `logo-horizontal-dark.svg` / `logo-horizontal-dark@2x.png` | 网站深色模式 / 大图叠加顶栏主标（透明背景） |
| `logo-mark-light.svg` / `logo-mark-dark.svg` | 独立无文字图形主标（浅/深色，透明背景） |
| `favicon.svg` | 现代浏览器矢量 Favicon（自动适配浅色/深色标签页） |
| `favicon.ico` | 兼容版多尺寸图标（内置 16×16 / 32×32 / 48×48） |
| `app-icon-square.svg` / `icon-512.png` | 512×512 方形应用图标 / PWA / 社交媒体头像 |
| `apple-touch-icon.png` | iOS 主屏幕 180×180 图标 |

## 网页快速接入示例

```html
<!-- 放入 <head> 中 -->
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta name="theme-color" content="#1A1B1E" />
```
