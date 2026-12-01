# 植愈手账 v2 · 绿植动态浇水日记（PWA + 微信小程序双端仓库）

温暖手账插画风的家庭绿植动态浇水日记，结合 **实时气温曲线、天气湿度、季节物候、光照位置、花盆材质、配土介质、盆径大小** 与 **历史浇水习惯校准**，为你动态计算每一盆绿植的建议浇水节奏。

本仓库同时支持两种形态：
1. **Web PWA 独立应用**：直接托管在 GitHub Pages（`main` 分支根目录 `/`），支持安卓 Chrome / iOS Safari 一键安装到手机桌面与离线使用。
2. **原生微信小程序**：本地 `git pull` 后直接用微信开发者工具导入根目录即可预览调试，附带 AI 拍照识花安全代理云函数模板。

---

## 📱 方式一：手机端安装 PWA（GitHub Pages）

- **在线地址**：`https://allenwang-lgtm.github.io/zhiyu-shouzhang/`
- **安卓 Chrome**：浏览器打开后，点击地址栏或右上角菜单中的 **「安装应用」 / 「添加到主屏幕」**，或在应用右上角「整理台」点击 **「一键安装」**。
- **iOS Safari**：Safari 打开后，点击底部 **分享按钮 →「添加到主屏幕」**，桌面将显示手绘龟背竹图标并以全屏独立模式启动。

### PWA 核心文件
- `index.html`：纯净单页应用（已清理预览期 CSP/临时脚本，注册 `sw.js` 并支持 `beforeinstallprompt`）
- `manifest.webmanifest`：标准 Web App Manifest（适配 GitHub Pages 子路径 `./`）
- `sw.js`：轻量离线缓存 Service Worker（HTML 网络优先 + 离线回退，静态资源缓存优先）
- `icon-192.png` / `icon-512.png` / `apple-touch-icon.png`：手绘龟背竹风格应用图标（兼容 Android Maskable 与 iOS 主屏圆角）

---

## 💬 方式二：原生微信小程序本地预览

### 1. 导入微信开发者工具
1. 拉取最新代码：`git pull`
2. 打开 **微信开发者工具** → 点击 **「导入项目」** → 选择本仓库根目录（根目录 `project.config.json` 已自动指向 `miniprogram/` 和 `cloudfunctions/`）。
3. 将 AppID 替换为你的小程序 AppID（本地体验也可直接使用 **测试号**）。
4. 开发调试阶段已在 `project.config.json` 中默认关闭域名校验（`urlCheck: false`）；若需发布上线，请在微信公众平台 → 开发管理 → 服务器域名中添加 `request` 合法域名：
   - `https://api.open-meteo.com`
   - `https://geocoding-api.open-meteo.com`

### 2. 核心功能与页面（5 个原生页面）
| 页面路径 | 名称 | 核心能力 |
| --- | --- | --- |
| `pages/balcony/balcony` | 我的阳台 | 全国 105 城 + `wx.getLocation` 自动定位 + Open-Meteo 实时天气、温度滑块实时重算、防冻/遮阴提醒、一键浇水与撤销 |
| `pages/journal/journal` | 浇水手账 | 本月浇水统计、交互式养护月历、5 种养护动作印章（润/雾/肥/修/记）与时间轴 |
| `pages/guide/guide` | 养护小抄 | 季节气候贴士、动态公式 v2 说明、30 种手绘植物图鉴（Base64 SVG）与实时间隔估算 |
| `pages/detail/detail` | 植物档案 | 8 因子算法拆解单、**个人浇水习惯校准**（满 3 次浇水自动提示微调基准）、快捷养护与编辑删除 |
| `pages/plant-form/plant-form` | 入住/编辑阳台 | 拍照/选图、AI 拍照识花填表（云函数 + 演示模式）、30+1 种手绘选择、配土介质与盆器配置、实时建议预览 |

### 3. 部署 AI 拍照识花云函数（选配）
本仓库提供 `cloudfunctions/identifyPlant/` 云函数模板，API Key 仅保存在微信云端环境变量中，避免前端泄露密钥：

1. 在微信开发者工具中开通 **云开发**，如使用指定环境可在 `miniprogram/app.js` 中填写 `cloudEnvId`。
2. 右键 `cloudfunctions/identifyPlant` → **「上传并部署：云端安装依赖」**。
3. 打开 **云开发控制台 → 云函数 → `identifyPlant` → 函数配置 → 环境变量**，添加以下变量：
   - `VISION_API_KEY`（必填）：多模态视觉大模型 API Key
   - `VISION_PROVIDER`（可选）：`openai_compat`（默认，兼容通义千问 VL / 豆包 / GPT-4o）或 `gemini`
   - `VISION_ENDPOINT`（可选）：默认 `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions`
   - `VISION_MODEL`（可选）：默认 `qwen-vl-plus`（`gemini` 模式下默认 `gemini-2.0-flash`）

未配置云开发时，也可直接在「入住阳台」页面点击 **「演示识图」** 体验完整的自动填表流程。

---

## 📂 目录结构

```text
.
├── index.html                      # Web PWA 主应用（GitHub Pages 入口）
├── manifest.webmanifest            # PWA 应用清单
├── sw.js                           # PWA 轻量离线缓存 Service Worker
├── icon-192.png                    # Android / PWA 192×192 手绘龟背竹图标
├── icon-512.png                    # Android / PWA 512×512 手绘龟背竹图标
├── apple-touch-icon.png            # iOS Safari 180×180 主屏图标
├── project.config.json             # 微信开发者工具项目配置
├── README.md                       # 项目说明文档
├── miniprogram/
│   ├── app.js / app.json / app.wxss / sitemap.json
│   ├── images/                     # TabBar 图标（81×81 PNG）
│   ├── utils/
│   │   ├── data.js                 # 全国 105 城、30+1 植物品种、配土/盆器/气候常量
│   │   ├── plantSvg.js             # 30+1 种手绘植物 Base64 SVG Data URI
│   │   ├── watering.js             # 动态浇水算法 v2 + 个人习惯校准 + 气候预警
│   │   ├── weather.js              # 105 城检索 + wx.getLocation + Open-Meteo 实时天气
│   │   ├── storage.js              # wx 本地缓存读写与状态更新
│   │   └── aiIdentify.js           # 云函数识花调用 + 演示模式
│   └── pages/
│       ├── balcony/                # 我的阳台（Tab 1）
│       ├── journal/                # 浇水手账（Tab 2）
│       ├── guide/                  # 养护小抄（Tab 3）
│       ├── detail/                 # 植物档案详情页
│       └── plant-form/             # 入住 / 编辑植物表单页
└── cloudfunctions/
    └── identifyPlant/              # 多模态视觉模型安全转发云函数模板
        ├── index.js
        ├── package.json
        └── config.json
```
