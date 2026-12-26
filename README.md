# RE & Craft Studio — 全栈逆向取证与高保真参考复现工作台

同源双端工程：同时交付 **纯 Antigravity 原生满配版** 与 **纯 MusePi Track A 原生满配版** 两个独立自包含、零第三方 npm 依赖、内置全新电脑自动下载校验安装的插件包。

- **REA (`morluto/rea`)**：全栈深度逆向主力（原生二进制 PE/ELF/Mach-O、Electron/ASAR、Wakaru JS、.NET、Android/JVM、Frida 运行时追踪）。
- **Craft Anything (`storytold/craft-anything`) 裁剪桥**：仅白名单暴露 16 个互补工具与 5 个核心目标/会话工具（`core_target_*` / `core_session_show`），仅深度模式可用的工具需由用户确认后切换至 Deep 模式（`re_craft_set_mode`），硬拦截 `rebuild_*` 外部 Agent 套娃。
- **首次使用零配置自举**：自动识别 OS/架构，从 GitHub Releases 下载官方便携包并强制 **SHA-256** 校验，提取 `craft-anything-cli` 至 `~/.re-craft-studio/bin/`（免装 Rust）。

## 目录结构

```text
re-craft-studio/
├── core/                               # 双端 100% 共享核心资产
│   ├── agents/{reverse-investigator,ui-interaction-extractor,fidelity-auditor}.md
│   ├── assets/logo.svg
│   ├── rules/{AGENTS,clean-room-and-evidence}.md
│   ├── scripts/{bootstrap-deps,craft-bridge-mcp,doctor,pre-tool-guard,workspace-state}.mjs
│   └── skills/{re-setup,re-investigate,craft-reproduce,craft-verify}/
├── packages/
│   ├── antigravity/                    # 纯 Antigravity 原生包源码
│   └── musepi/                         # 纯 MusePi Track A + Agent Plugins 1.0.0 包源码
├── scripts/sync-packages.mjs           # 纯递归同步组装脚本（无软链接）
└── dist/
    ├── antigravity-re-craft-studio/    # 自包含 Antigravity 发行目录
    └── musepi-re-craft-studio/         # 自包含 MusePi 发行目录
```

## 界面预览

以下截图由视觉探针加载真实样式表渲染（工作台展示内置 `DEMO · 校准示例`，非实拍对比数据）。

### Antigravity（MCP Apps 工作台与环境卡）

![Antigravity RE & Craft Workbench](docs/assets/agy-workbench-dark.png)

![Antigravity Doctor Card](docs/assets/agy-doctor-card-dark.png)

### MusePi（原生 Track A 右侧面板 · 浅色 / 深色）

| 浅色主题 | 深色主题 |
| --- | --- |
| ![MusePi Panel Light](docs/assets/musepi-panel-light.png) | ![MusePi Panel Dark](docs/assets/musepi-panel-dark.png) |

## 安装方法

### 1. Antigravity

> `agy plugin install` 目前支持本地目录或 `plugin@marketplace`（`agy plugin validate` 额外支持 GitHub URL / `.zip`）。

```powershell
# 克隆后安装（或下载 Release 中的 antigravity-re-craft-studio-1.2.4.zip 解压）
git clone https://github.com/MuseLinn/re-craft-studio.git
agy plugin validate --strict ./re-craft-studio/dist/antigravity-re-craft-studio
agy plugin install ./re-craft-studio/dist/antigravity-re-craft-studio

# 或直接远程校验 GitHub 子目录
agy plugin validate --strict https://github.com/MuseLinn/re-craft-studio/tree/main/dist/antigravity-re-craft-studio
```

### 2. MusePi

> `musepi plugin install` 支持 npm 包、Git 仓库、`https://.../*.tgz` 压缩包与本地目录（MusePi ≥ 0.8.5 为**复制**安装，≤ 0.8.4 为链接；开发热重载请使用 `musepi plugin link <dir>`）。

```powershell
# 方式 A：通过 npm 一键安装（推荐，支持后续自动更新）
musepi plugin install musepi-re-craft-studio

# 方式 B：从 GitHub Release tarball 安装
musepi plugin install https://github.com/MuseLinn/re-craft-studio/releases/download/v1.2.4/musepi-re-craft-studio-1.2.4.tgz

# 方式 C：克隆后本地复制安装（或 GUI 设置 → 插件 → 本地路径/拖入文件夹）
musepi plugin install ./re-craft-studio/dist/musepi-re-craft-studio

# 开发热重载（符号链接）
musepi plugin link ./re-craft-studio/packages/musepi
```

## 常用开发与自检命令

```bash
node scripts/sync-packages.mjs
node core/scripts/doctor.mjs
node core/scripts/bootstrap-deps.mjs --check
node core/scripts/bootstrap-deps.mjs --auto
agy plugin validate --strict dist/antigravity-re-craft-studio
```

## License

Apache-2.0
