# RE & Craft Studio v1.2.2 (Antigravity Edition)

全栈逆向取证与高保真参考复现工作台，协同 **REA** (`morluto/rea`) 与 **Craft Anything** (`storytold/craft-anything`) 裁剪桥接能力。

## 包含组件
- `plugin.json`: Antigravity 原生插件清单（`$schema: https://antigravity.google/schemas/v1/plugin.json`）
- `mcp_config.json`: 挂载 `rea` 与 `craft` 两个 stdio MCP 服务
- `hooks.json`: 毫秒级同步 `PreToolUse` 守卫（拦截 `rebuild_*` 套娃调用与原始转储污染源码目录）
- `agents/`: 3 个上下文隔离专职子代理（`reverse-investigator`、`ui-interaction-extractor`、`fidelity-auditor`）
- `rules/`: 常驻规则（首次自动配置引导、证据溯源铁律、净室卫生与 `.agents/re-craft/` 隔离落盘）
- `skills/`: 4 个核心技能（`re-setup`、`re-investigate`、`craft-reproduce`、`craft-verify`）及配套领域手册
- `scripts/`: 零第三方依赖跨平台脚本（`bootstrap-deps.mjs`、`craft-bridge-mcp.mjs`、`doctor.mjs`、`pre-tool-guard.mjs`）

## 快速验证与安装
```bash
agy plugin validate --strict .
agy plugin install .
```

首次使用发起逆向/复现请求时，Agent 会自动检测 `~/.re-craft-studio/config.json` 并引导一键下载经 SHA-256 校验的 `craft-anything-cli` 官方预编译二进制（无需安装 Rust）。
