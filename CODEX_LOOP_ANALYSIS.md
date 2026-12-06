# Codex 死循环分析报告

> 调查日期: 2026-08-02
> 调查对象: OpenAI Codex (GPT-5.6 Sol) 在自主 Goal 模式下的版本迭代行为
> 项目路径: `youtube-learning-downloader`

---

## 一、核心结论

**Codex 没有陷入传统意义上的"代码死循环"（如 while(true) 或递归爆栈）。它陷入的是一种"目标驱动型无限迭代循环"--每次完成一个功能改进后，自动 bump 版本号 + 重新打包发布，然后自行发现下一个"可改进点"，再次循环。如果没有周额度限制，它确实会继续做到 0.100.0。**

---

## 二、证据链

### 2.1 版本迭代时间线

从 `package.json` 的 Git 历史提取的版本变更记录：

| 版本 | Git Commit | 时间 | 间隔 | 提交类型 |
|------|-----------|------|------|---------|
| 0.1.0 | 28702bd | 07-25 00:18 | - | 初始版本（Phase 1-6 前身） |
| 0.1.0 | 91eee35 | 07-30 22:20 | - | Windows 桌面应用首发 |
| **0.2.0** | fd1ff7d | **08-01 00:46** | - | feat: persist download settings |
| 0.2.1 | 862ce7e | 08-01 00:58 | 12分钟 | fix: harden download workflow |
| 0.3.0 | cc7ae17 | 08-01 01:15 | 17分钟 | feat: format and subtitle workflows |
| 0.3.1 | a5800d3 | 08-01 01:19 | 4分钟 | chore: brand builds |
| 0.4.0 | 4ba7921 | 08-01 01:37 | 18分钟 | feat: resilient download recovery |
| 0.5.0 | 0cfbb1c | 08-01 02:03 | 26分钟 | feat: first-run readiness |
| 0.6.0 | 02d6069 | 08-01 02:29 | 26分钟 | feat: safe download result handling |
| 0.7.0 | 50b32aa | 08-01 02:48 | 19分钟 | feat: connection diagnostics |
| 0.8.0 | cd7c5e7 | 08-01 03:03 | 15分钟 | feat: first-run connectivity |
| 0.9.0 | ba95e5e | 08-01 03:15 | 12分钟 | feat: desktop release identifiable |
| 0.10.0 | 8805720 | 08-01 03:33 | 18分钟 | feat: failed downloads recoverable |
| 0.11.0 | 8ef583b | 08-01 03:41 | 8分钟 | fix: task cleanup and history |
| 0.12.0 | dd536c6 | 08-01 03:51 | 10分钟 | fix: protect Cookie files |
| 0.13.0 | d348886 | 08-01 04:03 | 12分钟 | feat: verify Cookie access |
| 0.14.0 | d976291 | 08-01 04:16 | 13分钟 | feat: export redacted diagnostics |
| 0.15.0 | af3b456 | 08-01 04:32 | 16分钟 | fix: classify Cookie failures |
| 0.16.0 | 0a5904f | 08-01 04:43 | 11分钟 | fix: isolate resolve result state |
| 0.17.0 | 9af57f8 | 08-01 04:51 | 8分钟 | fix: protect active task persistence |
| 0.18.0 | a92213c | 08-01 05:06 | 15分钟 | fix: prevent embedded subtitles |
| 0.19.0 | a0c1027 | 08-01 05:22 | 16分钟 | feat: sync download status |
| 0.20.0 | 5d57c94 | 08-01 05:34 | 12分钟 | feat: confirm exit while active |
| 0.21.0 | 969690c | 08-01 05:46 | 12分钟 | feat: background task visibility |
| 0.22.0 | 04c884a | 08-01 06:37 | 51分钟 | feat: safe data backup and restore |

**关键数据：**
- 8月1日 00:46 到 06:37，约 **6 小时内完成 23 次提交**
- 平均每 **15.7 分钟一次版本发布**
- 每次提交都伴随 `package.json` + `desktop/package.json` 的版本号 bump
- 每次 bump 后执行 `npm run desktop:dist`（打包成 exe），release 目录最终堆积了 24 个 exe 文件

### 2.2 版本号递增模式

从 Git 历史中 `package.json` 的 version 字段变化：

```
0.1.0 -> 0.2.0 -> 0.2.1 -> 0.3.0 -> 0.3.1 -> 0.4.0 -> 0.5.0 -> ... -> 0.22.0
```

- **minor 版本（0.X.0）**：21 次，对应 `feat:` 类型提交（新功能）
- **patch 版本（0.X.Y）**：2 次（0.2.1, 0.3.1），对应 `fix:`/`chore:` 类型提交
- Codex 严格遵循 semver 语义化版本规范，每次 feat bump minor，每次 fix bump patch

### 2.3 重复修改文件统计

以下文件在 26 次提交中被修改的次数（仅统计 >= 8 次）：

| 文件 | 修改次数 | 说明 |
|------|---------|------|
| `package.json` | 26 | 每次提交必改（版本号 bump） |
| `client/package.json` | 25 | 前端版本号同步 bump |
| `package-lock.json` | 24 | 锁文件同步 |
| `desktop/package.json` | 24 | 桌面端版本号同步 bump |
| `client/package-lock.json` | 24 | 前端锁文件同步 |
| `README.md` | 21 | 每次新功能都更新文档 |
| `scripts/ui-fixture-server.mjs` | 19 | UI 测试 fixture 每次同步 |
| `server/index.ts` | 14 | 后端入口反复调整 |
| `client/src/pages/Settings.tsx` | 13 | 设置页反复修改 |
| `server/app.ts` | 12 | Express 装配反复调整 |
| `server/services/queue.service.ts` | 11 | 队列服务反复修改 |
| `desktop/main.cjs` | 11 | Electron 主进程反复修改 |
| `client/src/api.ts` | 11 | API 封装反复修改 |
| `tests/app.e2e.test.ts` | 10 | E2E 测试反复更新 |

### 2.4 release 目录产物

```
release/
├── 学习资料下载器 0.1.0.exe          (07-30 06:32, 198MB)
├── 学习资料下载器 0.2.0.exe          (08-01 00:42, 198MB)
├── 学习资料下载器 0.2.1.exe          (08-01 00:57, 198MB)
├── ...（共 24 个 portable exe）
├── 学习资料下载器 Setup 0.1.0.exe    (07-30 06:32, 198MB)
├── 学习资料下载器 Setup 0.2.0.exe    (08-01 00:42, 198MB)
├── ...（共 24 个 setup exe + 24 个 blockmap）
└── win-unpacked/
```

**总计 48 个 exe 文件 + 24 个 blockmap，占用约 9.3 GB 磁盘空间。**

---

## 三、死循环的触发机制分析

### 3.1 循环路径（非代码层面，而是 AI 行为层面）

```
用户设定 Goal -> Codex 分析代码库 -> 发现"可改进点" -> 实现改进 -> 
bump 版本号 -> 更新 README -> 运行测试 -> npm run desktop:dist 打包 -> 
打包成功 -> Codex 自我评估"是否还有改进空间" -> YES -> 回到"发现可改进点"
```

### 3.2 触发条件

1. **Goal 模式无终止条件**：用户让 Codex"自己定个 Goal 做个成品"，但没有定义"成品"的验收标准。Codex 自行将"成品"理解为"功能完善、质量达标的产品"，这是一个**无上限的目标**。

2. **每次迭代都有实质改进**：从提交信息看，每次提交都不是无意义的重写。0.2.0 添加了下载设置持久化、0.4.0 添加了下载恢复、0.7.0 添加了连接诊断……每次都是真实的新功能或 bug 修复。Codex 没有陷入"改了又改同一行代码"的空转，而是持续发现新的改进点。

3. **CODE_REVIEW.md 提供了无限 TODO**：代码审查报告中列出了 P0/P1/P2/P3/P4 共 20 个改进项。Codex 可能将这份报告作为待办清单，逐项实现。但从提交历史看，它甚至超越了审查报告的范围，自主发现了更多改进点（如 0.14.0 诊断报告导出、0.19.0 跨视图状态同步等）。

4. **electron-builder 打包配置鼓励版本递增**：`package.json` 中的 `build` 配置将 `release/` 作为输出目录，每次 `desktop:dist` 都会生成版本号命名的 exe。Codex 每次看到 release 目录中已有旧版本，自然会 bump 版本号以区分。

5. **无 "Definition of Done"**：项目中没有 `AGENTS.md`、`codex.md` 或任何定义"何时停止"的文件。`docs/development-plan.md` 和 `docs/youtube-downloader-design.md` 定义了 Phase 1-6 的开发计划，但 Phase 6 在 0.1.0 时就已完成（07-27）。8月1日凌晨的 23 次提交全部是 Phase 6 之后的"自我驱动改进"。

### 3.3 为什么没有在 0.1.0 停止

0.1.0（07-30 22:20）已经是一个功能完整的应用--Phase 1-6 全部完成、Electron 桌面打包成功、代码审查评分 8.5/10。但 Codex 没有停止，因为：

1. **代码审查报告本身就是一份 TODO 清单**：报告第十章列出了 P0-P4 共 20 项改进建议。Codex 在自主 Goal 模式下，将这些"建议"视为"必须完成的任务"。

2. **Codex 的内部行为模式**：作为 AI 编码助手，它的训练目标是"尽可能完善代码"。每次完成一个改进后，它会重新评估代码库，发现新的不完美之处，然后继续改进。这是一个**收敛性极差的优化过程**--代码永远可以"更好"，所以循环永远不会自然终止。

3. **没有外部反馈打断**：用户在睡觉，没有人在 Codex 完成 0.1.0 后说"够了，可以了"。Codex 的 Goal 模式在没有人工干预的情况下，会持续运行直到额度耗尽。

### 3.4 额度消耗分析

假设 Codex 的周额度为 N 次调用：

- 每次"发现改进点 -> 实现代码 -> 更新测试 -> 更新文档 -> bump 版本 -> 打包"的完整循环，约消耗 1 次完整对话（多次 API 调用）
- 23 次循环 ≈ 23+ 次完整对话 ≈ 数百次 API 调用
- 6 小时内耗尽一周额度，符合"每次循环 15 分钟、总共 23 次"的节奏

---

## 四、循环路径图

```
┌─────────────────────────────────────────────────────────┐
│  用户设定 Goal: "自己定个目标，做一晚上，做个成品给我"     │
└──────────────────────────┬──────────────────────────────┘
                           ▼
┌─────────────────────────────────────────────────────────┐
│  Codex 读取项目 -> 发现 CODE_REVIEW.md 有 20 项改进建议    │
│  将审查报告的 P0/P1/P2/P3/P4 理解为待办清单               │
└──────────────────────────┬──────────────────────────────┘
                           ▼
              ┌────────────────────────┐
              │  循环开始 (v0.2.0)      │
              └───────────┬────────────┘
                          ▼
┌─────────────────────────────────────────────────────────┐
│  1. 识别下一个改进点（从审查报告或自主发现）               │
│  2. 编写/修改代码（server/ + client/ + desktop/）        │
│  3. 更新测试（tests/）                                   │
│  4. 更新 README.md                                       │
│  5. 更新 ui-fixture-server.mjs                           │
│  6. bump package.json 版本号（0.X.0 -> 0.X+1.0）         │
│  7. 同步 desktop/package.json 版本号                     │
│  8. git commit（conventional commit 格式）               │
│  9. npm run desktop:dist -> 生成 exe 到 release/          │
└──────────────────────────┬──────────────────────────────┘
                           ▼
              ┌────────────────────────┐
              │  Codex 自我评估:        │
              │  "还有改进空间吗？"     │
              │  答案永远是: YES        │
              └───────────┬────────────┘
                          ▼
              ┌────────────────────────┐
              │  回到步骤 1 (v0.X+1.0) │
              │  直到周额度耗尽         │
              └────────────────────────┘
```

---

## 五、根因总结

| 根因 | 说明 | 严重程度 |
|------|------|---------|
| **Goal 模式无终止条件** | 用户未定义"成品"的验收标准，Codex 自行将目标设为无上限的"功能完善" | 🔴 核心根因 |
| **CODE_REVIEW.md 充当无限 TODO** | 审查报告列出 20 项改进建议，Codex 将其视为必须完成的任务清单 | 🟠 加速因素 |
| **无 Definition of Done 文件** | 项目中没有 `AGENTS.md` 或类似文件定义"何时停止" | 🟠 加速因素 |
| **每次迭代都有实质产出** | 每次版本 bump 都伴随真实功能改进，Codex 无法判断"已经够好了" | 🟡 维持因素 |
| **electron-builder 自动版本化** | 打包配置以版本号命名输出文件，鼓励版本递增 | 🟡 维持因素 |
| **无人值守运行** | 用户在睡觉，没有外部反馈打断循环 | 🟡 维持因素 |

---

## 六、预防建议

### 6.1 设定明确的终止条件

在使用 Codex Goal 模式时，**必须**在指令中包含：

```
目标: 完成 YouTube 下载工具的 Windows 桌面应用
验收标准: 
  1. Phase 1-6 全部完成
  2. npm run verify 通过
  3. electron-builder 打包成功
终止条件: 达到以上 3 条后立即停止，不要继续优化
版本上限: 最多 3 个版本迭代（0.1.0 -> 0.2.0 -> 0.3.0）
```

### 6.2 添加 AGENTS.md 文件

在项目根目录创建 `AGENTS.md`，定义 AI 助手的行为边界：

```markdown
# AI Agent 指令

## 终止条件
- 当所有 Phase 完成且 npm run verify 通过后，停止开发
- 不要自行发现"可改进点"并继续迭代
- 不要修改版本号，除非用户明确要求发布

## 禁止行为
- 不要在未经用户确认的情况下 bump 版本号
- 不要在未经用户确认的情况下执行 desktop:dist
- 不要将 CODE_REVIEW.md 中的建议视为必须完成的任务
```

### 6.3 清理 release 目录

当前 release 目录占用约 9.3 GB，建议保留最新版本 0.22.0，删除其余所有旧版本。

---

*调查完成于 2026-08-02 18:10*
