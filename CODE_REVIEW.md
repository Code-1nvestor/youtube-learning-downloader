# youtube-learning-downloader 代码审查报告

> 审查对象: `youtube-learning-downloader/` 目录下由 Codex (GPT-5.6 Sol) 编写的全部源代码
> 审查日期: 2026-07-31
> 审查范围: server/ (27 个 TS 文件) + client/ (12 个 TSX/TS 文件) + desktop/ + scripts/ + tests/ + 配置文件

---

## 一、项目概览

### 1.1 技术栈

| 层级 | 技术选型 |
|------|---------|
| 后端 | Node.js 22 + TypeScript (strict + noUncheckedIndexedAccess) + Express 4 |
| 下载引擎 | yt-dlp CLI + FFmpeg (通过 spawn 封装) |
| 前端 | React 18 + Vite 5 + Tailwind CSS 3 + Zustand 4 |
| 持久化 | node:sqlite (Node 22 内置实验性模块, 零原生依赖) |
| 桌面壳 | Electron 43 + electron-builder |
| 构建 | esbuild (server bundle) + Vite (client) |
| 测试 | node:test + node:assert |

### 1.2 项目结构

```
youtube-learning-downloader/
├── server/                    # 后端 (27 个 TS 文件)
│   ├── index.ts              # 启动入口
│   ├── app.ts                # Express 装配
│   ├── config.ts             # 配置加载
│   ├── core/                 # 核心引擎层
│   │   ├── yt-dlp.service.ts    # yt-dlp 封装
│   │   ├── process.ts           # 子进程执行器
│   │   ├── url-classifier.ts    # URL 分类器
│   │   └── bundled-tools.ts     # 工具二进制解析
│   ├── services/             # 业务服务层
│   │   ├── download.service.ts
│   │   ├── queue.service.ts
│   │   ├── cookie.service.ts
│   │   ├── naming.service.ts
│   │   ├── subtitle.service.ts
│   │   └── history.service.ts
│   ├── routes/               # API 路由层
│   │   ├── resolve.ts
│   │   ├── download.ts
│   │   ├── queue.ts
│   │   ├── auth.ts
│   │   ├── subtitle.ts
│   │   └── history.ts
│   ├── db/                   # 数据库层
│   │   ├── database.ts
│   │   └── task-serializer.ts
│   └── types/                # 类型定义
│       ├── errors.ts
│       ├── result.ts
│       ├── video.ts
│       ├── download.ts
│       ├── auth.ts
│       ├── subtitle.ts
│       └── runtime.ts
├── client/                   # 前端
│   ├── src/
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   ├── api.ts            # API 封装
│   │   ├── store.ts          # Zustand 状态
│   │   ├── pages/            # 4 个页面
│   │   ├── components/       # 3 个组件
│   │   └── hooks/useTheme.ts
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   └── index.html
├── desktop/                  # Electron 桌面壳
│   ├── main.cjs
│   └── package.json
├── scripts/                  # 构建脚本
├── tests/                    # 4 个测试文件
└── package.json
```

### 1.3 代码量统计

- 后端 TypeScript: ~2,800 行 (含注释)
- 前端 TypeScript/TSX: ~1,200 行
- 桌面端 JavaScript: ~240 行
- 测试: ~100 行
- **总计约 4,400 行有效代码**

---

## 二、整体评分

### 综合评分: 8.5 / 10

| 维度 | 评分 | 说明 |
|------|------|------|
| 代码结构与组织 | 9.5/10 | 分层清晰, 职责边界明确, 目录结构合理 |
| 命名规范一致性 | 9/10 | 命名统一, 符合约定, 仅少量不一致 |
| 类型安全 | 9/10 | strict 模式 + noUncheckedIndexedAccess, 类型定义完善 |
| 错误处理 | 9/10 | 统一 AppError 体系, 错误翻译表完善 |
| 安全性 | 8/10 | shell:false 防注入, 路径校验, 但有改进空间 |
| 性能 | 8/10 | 进度节流, WAL 模式, flat-playlist 策略得当 |
| 可维护性 | 9/10 | 注释详尽, 架构文档化, 扩展指南清晰 |
| 测试覆盖 | 6/10 | 核心逻辑有测试, 但覆盖率偏低 |
| 最佳实践 | 8.5/10 | 整体优秀, 个别地方可优化 |

---

## 三、代码结构与组织审查

### 3.1 优点 (优秀)

**分层架构清晰**：项目采用了经典的四层架构:

```
routes (HTTP 层) -> services (业务层) -> core (引擎层) -> db (持久化层)
                     ↕ types (领域模型)
```

每一层职责边界明确:
- `routes/` 只做参数校验 + 调用服务 + 包装响应, 不含业务逻辑
- `services/` 负责业务编排, 不直接接触 yt-dlp 原始输出
- `core/` 是唯一允许接触 yt-dlp 原始 JSON 的地方 (代码注释明确声明)
- `db/` 只做序列化/反序列化, 不含业务逻辑

**依赖注入得当**: 所有服务通过构造函数注入依赖, 而非模块级单例。这使得测试时可替换 mock (如 `queue.service.test.ts` 中的 `ControlledDownloadService`)。

**类型定义集中管理**: `types/` 目录作为唯一类型定义源, 前端 `api.ts` 手动对齐, 避免了前后端类型漂移。

**文件命名一致**: 全部使用 kebab-case 文件名 + PascalCase 类名 + camelCase 方法名, 符合 TypeScript 社区约定。

### 3.2 改进建议

**问题 1: 前后端类型重复定义**

`client/src/api.ts` 中手动复制了所有领域类型 (VideoInfo, DownloadTask, CookieStatus 等), 共约 100 行重复代码。后端类型变更时前端无法自动感知。

- 位置: `client/src/api.ts` 第 32-152 行
- 建议: 使用共享类型包 (monorepo + shared/types) 或 codegen 自动生成前端类型

**问题 2: asyncHandler 在每个路由文件中重复定义**

`resolve.ts`、`download.ts`、`queue.ts`、`auth.ts`、`subtitle.ts` 各自定义了相同的 `asyncHandler` 函数。

- 位置: 5 个路由文件各自的第 19-26 行
- 建议: 提取到 `routes/utils.ts` 或 `types/result.ts` 中统一导出

**问题 3: tail 函数重复定义**

`download.service.ts` (第 234 行) 和 `yt-dlp.service.ts` (第 442 行) 各自定义了相同的 `tail` 函数。

- 建议: 提取到 `core/utils.ts`

---

## 四、命名规范审查

### 4.1 优点

- **一致性高**: 全项目统一使用 kebab-case 文件名、PascalCase 类名、camelCase 方法名
- **语义清晰**: `classifyQuery`、`translateYtDlpError`、`resolveToolBinary` 等命名准确表达意图
- **常量规范**: `ERROR_CODES`、`DEFAULT_OPTIONS`、`SCHEMA_VERSION` 等全大写
- **接口不加 I 前缀**: 符合 TypeScript 社区推荐

### 4.2 小问题

**问题 4: naming.service.ts 中变量名遮蔽**

```typescript
// naming.service.ts 第 35 行
const path = template   // 遮蔽了 node:path 模块名
  .replace('{course}', ...)
```

虽然该文件未导入 `node:path`, 但变量名 `path` 容易引起混淆。建议改名为 `result` 或 `rendered`。

**问题 5: 错误码语义不精确**

`queue.service.ts` 中多处使用 `INVALID_URL` 错误码表示"任务不存在"或"状态不允许操作":

```typescript
// queue.service.ts 第 247 行
throw new AppError('INVALID_URL', `任务不存在: ${id}`, undefined, 404);
// 第 249 行
throw new AppError('INVALID_URL', `任务当前状态(${task.status})不可暂停`);
```

`INVALID_URL` 语义是"URL 格式无效", 用于任务操作错误语义不匹配。建议新增 `TASK_NOT_FOUND` 和 `INVALID_STATE` 错误码。

---

## 五、潜在 Bug 与安全隐患

### 5.1 潜在 Bug

**Bug 1 (中风险): Queue 轮询 useEffect 依赖导致定时器竞态**

`Queue.tsx` 第 24-63 行的 `useEffect` 依赖 `[polling, setTasks, setPolling]`。当 `polling` 从 `false` 变为 `true` 时, 会重新创建定时器, 但旧定时器的清理依赖 `return` 函数执行时机。如果 `setPolling(true)` 在 `poll` 回调内触发 (第 39-41 行), 会导致 effect 重新执行, 可能在极短时间窗口内产生竞态。

```typescript
// Queue.tsx 第 37-41 行
if (!hasActive && polling) {
  setPolling(false);  // 触发 effect 重执行
} else if (hasActive && !polling) {
  setPolling(true);   // 触发 effect 重执行
}
```

建议: 使用 `useRef` 管理 `polling` 状态, 避免在 effect 依赖中引发重渲染循环。

**Bug 2 (低风险): notify 定时器未清理**

`store.ts` 第 80-84 行:

```typescript
notify: (msg) => {
  set({ notice: msg });
  setTimeout(() => set({ notice: null }), 3000);  // 未清理
},
```

如果用户在 3 秒内连续触发多次 `notify`, 之前的 `setTimeout` 不会被清除, 可能导致后一条通知被前一条的定时器提前清除。

建议: 用 `setTimeout` 返回值管理, 每次新通知清除旧定时器。

**Bug 3 (低风险): formatBytes 可能返回 NaN**

`History.tsx` 第 217-222 行:

```typescript
function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i] ?? 'B'}`;
}
```

当 `bytes` 为 0 时, `Math.log(0)` 返回 `-Infinity`, `i` 为 `-Infinity`, 结果异常。已有 `bytes === 0` 的前置检查 (第 218 行), 但如果 `bytes` 为负数仍会出问题。

**Bug 4 (极低风险): URL 分类器正则可能误匹配**

`url-classifier.ts` 第 42-44 行的 `looksLikePlaylist` 可能将包含 `?list=` 的普通文本误判为播放列表。不过考虑到这是个人工具且 yt-dlp 会做最终校验, 风险极低。

### 5.2 安全隐患

**安全 1 (中风险): Cookie 文件明文存储**

`cookie.service.ts` 将 Cookie 文件以明文写入 `.cookies/cookies.txt`。虽然注释提到 `.gitignore` 已忽略, 但文件本身无额外保护。

- 位置: `cookie.service.ts` 第 80-93 行
- 建议: Windows 上可考虑使用 DPAPI 加密, 或至少设置文件 ACL。不过对于个人桌面工具, 风险可接受。

**安全 2 (低风险): 下载路径未做沙箱校验**

`queue.service.ts` 的 `enqueue` 方法 (第 177 行) 使用 `path.resolve(this.options.downloadPath, relativePath)` 拼接路径, 但 `relativePath` 来自命名模板, 如果模板被恶意配置 (如 `{title}` 包含 `../../../`), 可能导致路径穿越。

对比: `subtitle.service.ts` 第 140-152 行做了路径穿越校验, 但 `queue.service.ts` 没有做。

- 位置: `queue.service.ts` 第 176-177 行
- 建议: 在 `naming.service.ts` 的 `apply` 方法中, 对最终路径做 `path.relative` 校验, 确保不逃出 `downloadPath`。

**安全 3 (良好): Electron 安全配置正确**

`desktop/main.cjs` 第 185-189 行正确配置了 `contextIsolation: true` + `nodeIntegration: false` + `sandbox: true`, 符合 Electron 安全最佳实践。

**安全 4 (良好): 只监听 127.0.0.1**

`index.ts` 第 142 行: `app.listen(config.port, '127.0.0.1', ...)`, 正确绑定了 localhost, 避免局域网暴露。

---

## 六、错误处理审查

### 6.1 优点 (优秀)

**统一错误体系**: 所有业务错误通过 `AppError` 抛出, 携带稳定 `code`。错误中间件统一处理, 前端只需根据 `code` 分支处理。

**错误翻译表完善**: `yt-dlp.service.ts` 和 `download.service.ts` 都有 `translateYtDlpError` / `translateError` 方法, 将 yt-dlp stderr 翻译为用户友好的中文错误信息。

**YouTube bot 验证处理**: 正确识别 "Sign in to confirm you're not a bot" 并映射到 `RATE_LIMITED`, 引导用户配置 Cookie。

**优雅退出**: `index.ts` 第 153-170 行实现了完整的优雅退出流程: 停止接收新连接 -> 关闭 DB -> 5 秒超时兜底。

**进程树终止**: `process.ts` 的 `terminateProcessTree` 在 Windows 上使用 `taskkill /T /F` 终止进程树, 避免 yt-dlp 启动的 ffmpeg 子进程泄漏。

### 6.2 改进建议

**问题 6: 路由层缺少全局 rate limiting**

虽然绑定了 127.0.0.1, 但没有 rate limiting 中间件。如果未来开放局域网访问, 可能被滥用。

**问题 7: notFoundHandler 使用了不恰当的错误码**

`app.ts` 第 88 行:

```typescript
res.status(404).json(fail(new AppError('INVALID_URL', '接口不存在', undefined, 404)));
```

`INVALID_URL` 语义是"URL 格式无效", 用于 404 路由不匹配语义不准确。建议使用 `NOT_FOUND` 或 `ROUTE_NOT_FOUND`。

**问题 8: queue.service.ts 的 pause/resume/cancel 错误码统一为 INVALID_URL**

如前述问题 5 所述, 所有任务操作错误都用 `INVALID_URL`, 语义不精确。

---

## 七、性能与可维护性

### 7.1 性能优点

**进度持久化节流**: `queue.service.ts` 第 367-386 行实现了 2 秒间隔的进度持久化节流, 避免高频写 DB。

**flat-playlist 策略**: `yt-dlp.service.ts` 使用 `--flat-playlist` 快速获取播放列表骨架, 避免逐视频获取详情的长时间等待。

**SQLite WAL 模式**: `database.ts` 第 60 行开启 WAL 模式, 读写不互相阻塞。

**输出体积上限**: `process.ts` 的 `maxOutputBytes` 默认 64MB, 防止大播放列表 JSON 撑爆内存。

### 7.2 性能改进建议

**问题 9: findNextQueued 线性扫描**

`queue.service.ts` 第 346-355 行的 `findNextQueued` 每次都遍历全部任务找最早入队的 `queued` 任务。任务数量大时 (如 100+), 每次 `tryStartNext` 都 O(n) 扫描。

建议: 维护一个按 `createdAt` 排序的优先队列, 或直接用数组 + 指针。

**问题 10: Queue.tsx 轮询间隔固定 1.5 秒**

所有活跃任务都用固定 1.5 秒轮询。如果有 10 个下载同时进行, 每秒约 0.7 次 API 请求。对于个人工具可接受, 但可以考虑 WebSocket 或 SSE 替代轮询。

### 7.3 可维护性优点

**注释质量极高**: 几乎每个文件都有模块级文档注释, 说明职责边界、设计决策、扩展指南。这是非常突出的优点。

**架构决策有记录**: 如"内存+DB 双写"、"不用 ORM"、"不用 React Router"等决策都有注释说明原因。

**Schema 版本化**: `database.ts` 使用 `PRAGMA user_version` 跟踪迁移进度, 为未来 schema 变更预留了路径。

---

## 八、最佳实践审查

### 8.1 符合最佳实践的地方

- `shell: false` 防止命令注入 (`process.ts` 第 89 行)
- `windowsHide: true` 隐藏子进程窗口 (`process.ts` 第 90 行)
- Electron 安全三件套: `contextIsolation` + `nodeIntegration: false` + `sandbox: true`
- 单实例锁: `desktop/main.cjs` 第 18 行 `app.requestSingleInstanceLock()`
- 端口占用自动回退: `desktop/main.cjs` 第 30-54 行 `getAvailablePort`
- 健康检查探活: 后端启动后等待 `/api/health` 就绪才创建窗口
- 前端防 FOUC: `index.html` 内联脚本在 React 加载前设置 `.dark` 类
- PWA 支持: Service Worker + manifest + 离线缓存策略
- 前端 API 重试机制: `api.ts` 第 198-247 行实现了带退避的重试逻辑
- `AbortSignal` 取消下载: `process.ts` 的 `runProcessStreaming` 支持 AbortSignal

### 8.2 可改进的地方

**问题 11: 测试覆盖率偏低**

只有 4 个测试文件, 覆盖了 url-classifier、naming.service、bundled-tools、queue.service。缺少以下关键模块的测试:
- `yt-dlp.service.ts` 的错误翻译逻辑 (mock yt-dlp 输出)
- `download.service.ts` 的 `parseProgress` 和 `buildDownloadArgs`
- `subtitle.service.ts` 的 `parseSrt` 和 `extractSrtBlock`
- `database.ts` 的迁移逻辑
- `cookie.service.ts` 的 `validateNetscapeFormat`

**问题 12: 缺少 ESLint/Prettier 配置**

项目没有 ESLint 和 Prettier 配置文件, 代码风格依赖手动维护。建议添加:
- `.eslintrc.json` (或 eslint flat config)
- `.prettierrc`
- 在 `package.json` 的 `verify` 脚本中加入 `eslint --max-warnings 0`

**问题 13: 缺少 .env.example**

`config.ts` 注释提到 `.env.example`, 但项目中未找到该文件。建议补充, 列出所有支持的环境变量及说明。

**问题 14: 前端缺少字幕预览/下载功能的 UI**

`api.ts` 定义了 `previewSubtitle` 方法 (第 318-329 行), 但前端页面中没有对应的字幕预览组件。字幕下载功能在后端已完整实现, 前端入口缺失。

---

## 九、如果是我会怎么从 0 到 1 开发这个项目

### 总体评价

Codex 的实现已经非常接近我会采用的方式。以下是我的方案, 并标注与现有实现的差异。

### 9.1 架构设计阶段

**我的方案 (与现有实现基本一致):**

1. **技术选型**: 同样选择 Node.js + TypeScript + Express 后端 + React + Vite 前端。yt-dlp CLI 是唯一可靠的选择 (YouTube API 配额有限且不支持下载)。
2. **分层架构**: 同样采用 routes -> services -> core -> db 四层。
3. **错误体系**: 同样设计统一 AppError + ErrorCode 枚举 + ApiResponse 契约。
4. **持久化**: 同样选择 SQLite (个人工具不需要 PostgreSQL)。但我会选择 `better-sqlite3` 而非 `node:sqlite`, 原因:
   - `node:sqlite` 仍是实验性模块, API 可能在未来版本变动
   - `better-sqlite3` 是成熟稳定的生产级库, 性能更好
   - 现有实现因 Windows 上 `better-sqlite3` 需要 VS 构建工具而改用 `node:sqlite`, 这是合理的权衡

**差异 1: 我会用 monorepo 管理共享类型**

```
packages/
  shared-types/    # 前后端共享的领域类型
  server/
  client/
```

避免前端 `api.ts` 中 100+ 行手动类型复制。

**差异 2: 我会在 Phase 1 就引入 ESLint + Prettier + Husky**

代码格式化和 lint 应从第一天就配置好, 而不是事后补充。

### 9.2 开发阶段划分

**Phase 1: 核心解析链路 (MVP)**
- yt-dlp 封装 (`process.ts` + `yt-dlp.service.ts`)
- URL 分类器 (`url-classifier.ts`)
- 解析 API (`/api/resolve`)
- 最简前端 (输入框 + 解析按钮 + 结果展示)

**Phase 2: 下载链路**
- 下载服务 (`download.service.ts`)
- 队列管理 (`queue.service.ts`)
- 命名服务 (`naming.service.ts`)
- 下载 API + 队列 API
- 前端下载配置 + 队列页

**Phase 3: 持久化与恢复**
- SQLite 集成 (`database.ts` + `task-serializer.ts`)
- 重启恢复逻辑
- 历史记录 API + 前端历史页

**Phase 4: Cookie 与字幕**
- Cookie 管理 (`cookie.service.ts` + API)
- 字幕服务 (`subtitle.service.ts` + API)
- 前端设置页 + 字幕预览组件

**Phase 5: 桌面化与打磨**
- Electron 集成 (`desktop/main.cjs`)
- PWA 支持
- 主题切换
- 错误边界
- 端口冲突处理

这个划分与现有实现基本一致, 说明 Codex 的开发计划是合理的。

### 9.3 关键设计决策对比

| 决策点 | Codex 的选择 | 我的选择 | 评价 |
|--------|-------------|---------|------|
| 进度解析 | `--progress-template` JSON | 同左 | ✅ 比正则解析更稳定 |
| 暂停/恢复 | kill + `--continue` | 同左 | ✅ 跨平台最可靠 |
| 前端路由 | Zustand view 状态 | 同左 | ✅ 页面少时更简洁 |
| ORM | 不用, 直接 SQL | 同左 | ✅ 个人工具保持轻量 |
| 内存+DB 双写 | 内存权威, DB 镜像 | 同左 | ✅ 性能与可靠性兼顾 |
| SQLite 驱动 | `node:sqlite` | `better-sqlite3` | ⚠️ 权衡不同 |
| 类型共享 | 手动复制 | monorepo shared | ⚠️ 可改进 |
| Cookie 存储 | 明文文件 | 同左 (个人工具) | ✅ 可接受 |
| Electron 安全 | contextIsolation + sandbox | 同左 | ✅ 符合最佳实践 |

---

## 十、如果是我的下一步开发计划

### 10.1 短期 (1-2 周)

**P0 - 修复已发现的问题:**

1. **修复 Queue.tsx 轮询竞态** (Bug 1): 重构轮询逻辑, 用 `useRef` 管理 polling 状态
2. **修复 store.ts notify 定时器泄漏** (Bug 2): 每次新通知清除旧定时器
3. **添加下载路径穿越校验** (安全 2): 在 `naming.service.ts` 中校验最终路径不逃出 `downloadPath`
4. **修正错误码语义** (问题 5/7/8): 新增 `TASK_NOT_FOUND`、`INVALID_STATE`、`NOT_FOUND` 错误码

**P1 - 提升工程质量:**

5. **补充单元测试**: 覆盖 `parseProgress`、`parseSrt`、`translateYtDlpError`、`validateNetscapeFormat`
6. **添加 ESLint + Prettier**: 统一代码风格, 加入 `verify` 脚本
7. **提取重复代码**: `asyncHandler`、`tail` 函数统一到 utils

### 10.2 中期 (1-2 月)

**P2 - 功能补全:**

8. **前端字幕预览组件**: 后端 API 已就绪, 前端需补全 UI
9. **设置持久化**: 当前下载路径、命名模板、并发数只能通过 `.env` 配置, 应支持前端设置并持久化到 `app_settings` 表
10. **下载格式选择器 UI**: 当前前端只有预设 (720p/1080p), 应支持从 `/api/download/formats` 获取实际可用格式让用户选择
11. **SSE 替代轮询**: 用 Server-Sent Events 替代 Queue 页的 1.5 秒轮询, 实现实时进度推送

**P3 - 健壮性提升:**

12. **yt-dlp 自动更新**: 添加 `yt-dlp -U` 自动更新检查
13. **下载失败自动重试**: 配置最大重试次数, 网络错误自动重入队列
14. **磁盘空间预检查**: 下载前检查磁盘可用空间
15. **日志系统**: 用 pino 替代 console.log, 支持日志级别和文件轮转

### 10.3 长期 (3+ 月)

**P4 - 高级功能:**

16. **播放列表订阅**: 定时检查频道/播放列表更新, 自动下载新视频
17. **下载速度限制**: 避免占用全部带宽
18. **代理配置 UI**: 前端配置 HTTP/SOCKS 代理
19. **多语言支持**: i18n 框架 (当前 UI 全中文硬编码)
20. **macOS/Linux 支持**: 扩展 Electron 打包到其他平台

---

## 十一、总结

### 11.1 整体评价

这是一份**质量显著高于平均水平**的 AI 生成代码。Codex (GPT-5.6 Sol) 展现了:

1. **出色的架构设计能力**: 四层分层 + 依赖注入 + 统一错误体系, 设计文档级别的注释
2. **扎实的工程实践**: strict TypeScript + 进程安全 + 优雅退出 + PWA + 主题切换
3. **对 YouTube/yt-dlp 生态的深入理解**: bot 验证处理、flat-playlist 策略、进度模板解析、Cookie 注入
4. **跨平台意识**: Windows taskkill 进程树终止、路径安全处理、Electron 桌面打包

### 11.2 主要不足

1. **测试覆盖率偏低** (6/10): 核心逻辑有测试, 但关键模块如错误翻译、进度解析、SRT 解析缺少测试
2. **前后端类型重复**: 手动复制而非共享, 存在漂移风险
3. **少量代码重复**: asyncHandler、tail 等工具函数重复定义
4. **错误码语义不精确**: `INVALID_URL` 被泛用于任务操作错误
5. **前端缺少字幕预览 UI**: 后端已实现但前端入口缺失

### 11.3 最终建议

这份代码**可以作为生产级个人工具直接使用**。如果要进一步发展为团队工具或开源项目, 优先解决:
1. 补充测试覆盖率到 80%+
2. 引入 ESLint + Prettier + Husky
3. monorepo 化共享类型
4. SSE 替代轮询
5. 完善前端字幕功能

---

*审查完成于 2026-07-31*