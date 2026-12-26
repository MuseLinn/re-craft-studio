# RE & Craft Studio v1.2.1 (MusePi Track A Edition)

适用于 MusePi 客户端的原生 Track A (Cordis) + Agent Plugins 1.0.0 插件包，协同 **REA** 与裁剪版 **Craft Anything** MCP 桥接能力。

## 包含组件
- `package.json`: MusePi Track A 插件清单（`musepi-re-craft-studio`，零外源依赖，静态判定 `runnable`）
- `config.json`: 声明式插件配置字段（`host.configStorage: "settings"`）
- `src/index.ts`: Cordis 具名导出入口（`name` / `inject` / `apply`），注册：
  - 设置项：`reCraftStudio.defaultDepth`、`reCraftStudio.craftAnythingCliPath`、`reCraftStudio.autoBootstrapOnFirstUse`（挂载到 `tools` 设置页）
  - 工具：`re_craft_doctor`、`re_craft_setup`（以及 `craft` MCP 桥接暴露的 `re_craft_set_mode` 与 `core_target_*` 工具）
  - 命令：`/re-doctor`、`/re-setup`
  - 系统提示词守则：`re-craft-studio-contract`
- `plugin.json` & `mcp.json`: Agent Plugins 1.0.0 规范清单（支持 `${PLUGIN_ROOT}` 展开挂载 `rea` 与 `craft`）
- `skills/`: 4 个核心技能（`re-setup`、`re-investigate`、`craft-reproduce`、`craft-verify`）及领域手册
- `scripts/`: 零第三方依赖跨平台脚本（`bootstrap-deps.mjs`、`craft-bridge-mcp.mjs`、`doctor.mjs`、`pre-tool-guard.mjs`）

## 安装方法
在 MusePi 客户端中打开：**设置 → 插件 → 本地路径 / 拖入文件夹**，选择本目录（`dist/musepi-re-craft-studio/` 或 `packages/musepi/`）即可安装并立即生效。
