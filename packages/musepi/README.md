# RE & Craft Studio v1.2.4 (MusePi Track A Edition)

适用于 MusePi 客户端的原生 Track A (Cordis) + Agent Plugins 1.0.0 插件包，协同 **REA** 与裁剪版 **Craft Anything** MCP 桥接能力。

## 包含组件
- `package.json`: MusePi Track A 插件清单（`musepi-re-craft-studio`，零外源依赖，静态判定 `runnable`）
- `config.json`: 声明式插件配置字段（`host.configStorage: "settings"`）
- `src/index.ts`: Cordis 具名导出入口（`name` / `inject` / `apply`），注册：
  - 设置项：`reCraftStudio.defaultDepth`、`reCraftStudio.craftAnythingCliPath`、`reCraftStudio.autoBootstrapOnFirstUse`（挂载到 `tools` 设置页）
  - 工具：`re_craft_doctor`、`re_craft_setup`（以及 `craft` MCP 桥接暴露的 `re_craft_set_mode` 与 `core_target_*` 工具）
  - 专项子代理：`reverse-investigator`、`ui-interaction-extractor`、`fidelity-auditor`（通过 `ctx.subagents.register` 从 `agents/*.md` 加载）
  - 运行时守卫：`ctx.on("tool_call")` 复用 `scripts/pre-tool-guard.mjs` 拦截 `rebuild_*`、`craft-anything-cli rebuild` 与向源码目录写入原始转储
  - 右侧工作台与 RPC：`panel.tab.re-craft`（含多目标切换、引擎环境矩阵与 `.recraft.json`/`.cany` Artifact 查看器）、`status` / `workspace` / `readArtifact` / `setMode` / `bootstrap`
  - 命令：`/re-doctor`、`/re-setup`
  - 系统提示词守则：`re-craft-studio-contract`（注入 `rules/clean-room-and-evidence.md` 完整取证与净室细则）
- `plugin.json` & `mcp.json`: Agent Plugins 1.0.0 规范清单（支持 `${PLUGIN_ROOT}` 展开挂载 `rea` 与 `craft`）
- `agents/` & `rules/`: 与 Antigravity 同源的 3 个专项子代理定义与完整规则文件
- `skills/`: 4 个核心技能（`re-setup`、`re-investigate`、`craft-reproduce`、`craft-verify`）及领域手册
- `scripts/`: 零第三方依赖跨平台脚本（`bootstrap-deps.mjs`、`craft-bridge-mcp.mjs`、`doctor.mjs`、`pre-tool-guard.mjs`、`workspace-state.mjs`）

## 安装方法
在 MusePi 客户端中打开：**设置 → 插件 → 本地路径 / 拖入文件夹**，选择本目录（`dist/musepi-re-craft-studio/` 或 `packages/musepi/`）即可安装并立即生效。
