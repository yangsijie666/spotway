# SpotWay（标点旅行）品牌资产规范

定稿方案：A2 圆润宽道定位针图标 + 曜石黑主调（`#1A1B1E`）+ 暖珊瑚强调色（`#E85D3F`，用于图标中心原点、英文 `Way` 与 M1-C 轨迹终点圆点）。

## 品牌色值规范

| 角色 | 浅色模式 | 深色模式 | 用途 |
|---|---|---|---|
| 主色（曜石黑） | `#1A1B1E` | `#FFFFFF` | 定位针主体、`Spot` 字标、App 图标底色 |
| 品牌强调色（暖珊瑚） | `#E85D3F` | `#E85D3F` | 定位针原点、`Way` 字标、M1-C 轨迹终点、核心激活态 |
| 中文副标灰 | `#52525B`（单行 `#3F3F46`） | `#A1A1AA`（单行 `#D4D4D8`） | 「标点旅行」中文名称 |
| 辅助饰线 | `#D4D4D8` | `#3F3F46` | M1-C 轨迹细线、M4 竖向分隔线 |

## 资产文件清单

| 文件（位于 `frontend/public/`） | 规格 / 变体 | 适用场景 |
|---|---|---|
| `brand/logo-horizontal-{light,dark}.{svg,@2x.png}` | M1-C 标点轨迹线双行横标（`238×98`） | 网站默认主标、顶栏、页脚 |
| `brand/logo-inline-{light,dark}.{svg,@2x.png}` | M4 单行细线分隔横标（`302×84`） | 官网单行紧凑导航栏、文档页眉 |
| `brand/logo-vertical-{light,dark}.{svg,@2x.png}` | M5 居中竖排标准标（`200×236`） | 登录页、空状态、分享海报封底 |
| `brand/logo-mark-{light,dark}.svg` | A2 独立图形标（`200×200`） | 移动端紧凑顶栏、水印、占位标 |
| `brand/app-icon-square.svg` / `icon-512.png` | 512×512 方形应用标（曜石黑底） | PWA、应用商店、社媒头像 |
| `favicon.svg` / `favicon.ico` | 自适应浅/深色矢量 + 多尺寸 ICO | 浏览器标签页图标 |
| `apple-touch-icon.png` | 180×180 iOS 图标 | Safari 添加到主屏幕 |

## 网页快速接入示例

```html
<!-- 放入 <head> 中 -->
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta name="theme-color" content="#1A1B1E" />
```
