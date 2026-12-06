# 当前 HEAD 代码评审计划（Sol / Luna）

## Summary

- 目标：对 `当前 HEAD` 做一次只读代码评审，默认将现有完整代码视为 `GPT-5.6 Sol` 的基线成果，并把当前分支最近几次增量提交视为需要重点关注的后续演进部分。
- 交付：输出按严重级别排序的评审结论，优先给出 bug、回归风险、行为不一致、缺失测试与文档偏差；若无明确问题，则明确说明“未发现 findings”，并补充残余风险。
- 范围：评审 `server/`、`client/`、`desktop/`、`tests/` 中与当前功能和最近提交主题直接相关的代码；不做任何代码修改、不运行写操作或破坏性命令。

## Current State Analysis

- 仓库内已有两份针对 `Sol` 基线的历史评审材料：
  - `CODE_REVIEW.md`
  - `docs/code-review-report.md`
- 当前分支为 `refs/heads/codex/ux-control-cookie-snapshot`，从 `.git/logs` 可见最近增量提交主题集中在：
  - `fix(client): preserve resolve state across views`
  - `fix(desktop): bundle Deno for YouTube EJS`
  - `fix(desktop): improve download control`
  - `fix(server): ignore Chrome crashpad process`
- 已完成的定向阅读表明，下列文件是本次评审的高优先级入口：
  - `client/src/store.ts`
  - `client/src/pages/Home.tsx`
  - `desktop/main.cjs`
  - `desktop/download-actions.cjs`
  - `server/services/browser-cookie-snapshot.ts`
  - `tests/browser-cookie-snapshot.test.ts`
  - `tests/download-actions.test.ts`
  - `README.md`
- 现有代码还包含近期扩展能力，评审时需要同步检查这些能力是否与最近增量产生耦合或回归：
  - 温和下载模式：`client/src/pages/Home.tsx`、`client/src/pages/Settings.tsx`、`server/index.ts`、相关测试
  - Deno 运行时：`server/config.ts`、`server/index.ts`、`README.md`
  - 桌面端文件动作与本地 API：`desktop/main.cjs`、`desktop/download-actions.cjs`

## Proposed Changes

### 1. 以历史评审为基线去重

- 先将 `CODE_REVIEW.md` 与 `docs/code-review-report.md` 作为“已知问题清单”。
- 执行时只把以下内容作为新的 review findings 输出：
  - 当前 HEAD 新引入的问题
  - 旧问题在当前 HEAD 仍存在且影响更大或表现已变化
  - 历史评审未覆盖、但在最近增量中暴露出的回归风险

### 2. 聚焦最近提交主题做定向审查

- `client/src/store.ts` + `client/src/pages/Home.tsx`
  - 重点检查跨页面保留解析状态后，是否出现错误状态、旧结果、旧输入、下载偏好或通知之间的状态串扰。
  - 检查 keyed subtree / Zustand 状态与局部 `useState` 的组合是否导致“显示保留但实际配置重置”或“旧视频配置误用于新视频”。
- `desktop/main.cjs` + `desktop/download-actions.cjs`
  - 重点检查桌面端下载控制、打开文件、定位文件、单实例与本地 API 交互是否有权限绕过、状态竞态、错误提示误导或资源释放问题。
  - 检查 `loadLocalApiData()` 的错误处理是否会把非备份接口错误误报成“诊断信息失败”。
- `server/services/browser-cookie-snapshot.ts`
  - 重点检查 crashpad 过滤逻辑是否过宽或过窄，是否会误判浏览器仍在运行或误放行仍占用 Cookie 的真实浏览器进程。
  - 对照 `tests/browser-cookie-snapshot.test.ts`，确认测试是否覆盖边界情况，尤其是带路径、带引号、不同参数顺序和非 Chrome 浏览器情形。
- `README.md`
  - 检查 Deno、桌面下载控制、Cookie 快照等说明是否与当前实现保持一致，避免文档承诺超出实际行为。

### 3. 做横向一致性检查

- 在上述入口文件之外，补查与其直接耦合的实现与类型：
  - `client/src/api.ts`
  - `server/index.ts`
  - `server/config.ts`
  - 必要时补查 `server/core/*`、`server/routes/*`、相关测试文件
- 核查以下 review 维度：
  - 正确性：状态机、条件分支、边界输入、错误码/提示是否准确
  - 安全性：路径、命令、桌面 IPC / 本地 API 信任边界是否收紧
  - 可维护性：重复逻辑、命名语义、注释与实现是否一致
  - 测试充分性：新增行为是否有对应测试，测试是否真正约束风险

### 4. 形成最终评审输出

- 输出顺序固定为：
  - Findings：按严重级别从高到低列出，附具体文件引用
  - Open Questions / Assumptions：仅列出会影响判断的剩余不确定点
  - Change Summary：用极简摘要说明本次评审覆盖了哪些区域
- 如果没有明确问题，则直接说明：
  - 未发现新的实质性 findings
  - 当前仍存在的残余风险或测试盲区

## Assumptions & Decisions

- 决策：按你的选择，以 `当前 HEAD` 作为评审对象，不单独追溯精确到 `Luna` 的作者身份。
- 假设：`Sol` 的历史评审文档可作为现有基线质量结论，但不能替代对当前 HEAD 的重新审视。
- 决策：本次评审以“发现问题”为主，不做重构建议清单，不把 `CODE_REVIEW.md` 中的历史建议自动升级为本次必须修复项。
- 决策：若执行中发现需要精确区分 `Luna` 提交边界，再利用 `.git/logs` 与相关文件做补充定位，但默认不阻塞当前评审。

## Verification

- 确认当前分支与最近提交链：`.git/HEAD`、`.git/logs/HEAD`、`.git/logs/refs/heads/codex/ux-control-cookie-snapshot`
- 复核历史基线材料：`CODE_REVIEW.md`、`docs/code-review-report.md`
- 复核重点实现与测试：
  - `client/src/store.ts`
  - `client/src/pages/Home.tsx`
  - `desktop/main.cjs`
  - `desktop/download-actions.cjs`
  - `server/services/browser-cookie-snapshot.ts`
  - `tests/browser-cookie-snapshot.test.ts`
  - `tests/download-actions.test.ts`
  - `README.md`
- 最终交付不包含任何代码修改、提交、版本号变更或打包动作。
