# 0.25.1 原视频解析测试结论

日期：2026-10-06。目标：<MEDIA_URL> 。

## 结论

已复现原来的 60000ms 超时，并在隔离测试中成功恢复解析。

直接卡点是 PO Token Provider。当前安装版的 Electron 运行环境用默认 TLS 设置经本机代理访问 YouTube 时，发生 BoringSSL `BAD_DECRYPT` 错误，导致 Token 请求反复失败并耗尽解析预算。同一安装版运行时只增加 `--tls-max-v1.2` 后，Token 生成成功；采用这一设置的隔离 Provider 配合同一安装版 yt-dlp、同一代理和原有 Cookie，完整解析成功。

这说明原有 Cookie 至少能用于本次解析，不应仅凭 `possibly_expired` 状态认定它失效；也不应把此次超时归咎于视频失效、Deno 处理过慢或仅仅 yt-dlp 版本旧。

当前证据定位的是本机环境的 Electron 默认 TLS / 代理连接兼容性问题，尚未确定更底层责任属于 Electron/BoringSSL、代理实现还是其组合，也不能外推所有机器均有同样问题。

## 实测对照

| 条件 | 结果 |
| --- | --- |
| 安装引擎 2026.07.04，匿名，原 mweb/Provider 方式 | 约 6.6 秒被要求登录确认不是机器人 |
| 官方 2026.08.19，匿名，相同方式 | 约 5.8 秒，同样要求人机验证 |
| 安装引擎，原 Cookie，当前运行的 Provider | 60.4 秒超时；7.5 秒开始取 Token，27.5 与 49.8 秒先后出现本机 /get_pot 的 20 秒读取超时，随后第三次请求 |
| 安装 Provider 代码，普通 Node，独立 Token 测试 | 成功生成 Token，外网步骤约 1.7 秒，不含模块冷加载 |
| 安装 Provider 代码，安装版 Electron 默认 TLS，独立测试 | YouTube 首页及备用挑战请求反复 BAD_DECRYPT；约 25.6 秒失败 |
| 同一 Electron / Provider，只加 TLS 1.2 参数 | 首页、挑战脚本及 GenerateIT 均成功，含启动约 5.6 秒生成 Token |
| 安装引擎 + 原 Cookie + TLS 1.2 的隔离 Electron Provider | 14.726 秒退出码 0，完整返回视频信息 |

成功结果：

- ID已省略。
- 标题已省略。
- 时长：544 秒。
- 返回 36 项格式信息（包含辅助图片轨等条目，并非 36 个视频清晰度选项）。
- 最高视频像素：1920×1080。
- 本次只获取元数据，没有下载视频媒体；尚未验证下载及其他链接。

成功对照使用独立、仅监听 127.0.0.1 的 HTTP 包装层调用原有 SessionManager；缓存从空开始。独立默认 TLS 测试本身也失败，TLS 1.2 对照成功，因此重启/清空缓存不是唯一变化的解释。后续正式修复仍需在原生产启动入口复测。

## 原因链

1. 匿名请求被 YouTube 要求登录；应用按已有逻辑使用保存的 Cookie。
2. 登录解析取得播放器信息，开始索取 mweb 所需的 GVS PO Token。
3. Token 组件的默认 TLS 代理连接发生 BAD_DECRYPT；获取主页挑战及备用挑战失败、重试。
4. yt-dlp 每次等待本机 /get_pot 最多 20 秒，多次请求累计超过应用 60 秒限时。
5. 应用只给出总超时，没有保留 Token 阶段的详细错误；首页又可能对 HTTP 504 再重试两轮。

其中第 1、2、4 步由指定视频实测确认，第 3 步由相同安装资源和运行时的独立对照确认。Deno/EJS 在原失败测试中约 1 秒处理完成。

## 建议的最小修复

在 `server/services/po-token-provider.service.ts` 的 Provider 子进程启动参数（当前第 108 行附近）为 Electron 运行环境增加：

```text
--tls-max-v1.2
```

该参数应仅作用于 Token 组件。它限制最高 TLS 版本为 1.2，继续保留 HTTPS 加密及证书校验；这是已实测有效的兼容性办法，会停止该组件使用 TLS 1.3。参数含义见 [Node 官方文档](https://nodejs.org/api/cli.html#--tls-max-v12)。

正式修改后应验证 Provider 参数、已有相关测试、`npm run verify` 和原链接的生产入口解析。用户本轮只要求解析测试，因此尚未改生产代码、版本号、安装文件或打包。

本轮不会要求重登来替代这一修复；单纯把解析超时加长，也不会修好 BAD_DECRYPT。

## 安全与清理

用户明确授权使用已保存 Cookie。两次登录解析均使用只允许当前 Windows 账号读取的临时副本；副本已删除，原 Cookie 的 SHA-256 前后相同。临时 Provider 及引擎进程已结束，现有应用和代理继续运行。

未输出 Cookie 内容、完整媒体 URL 或 Token 内容。结果文件保存脱敏日志和必要元数据。首次 Cookie 测试曾因授权表述不明确被自动审批拒绝；在用户明确授权后才实际执行。

## 本轮文件与测试范围

新建或生成的文件均位于 `.diagnostics/parse-20261006/`：

- `REPORT.md`：本结论。
- `anonymous-probe.mjs.txt`、`ANONYMOUS_RESULTS.json`：匿名安装引擎/新版对照。
- `probe.mjs.txt`、`RESULTS.json`：原 Cookie / 当前 Provider 的超时复现。
- `provider-probe.mjs.txt`、`PROVIDER_RESULTS.json`、`PROVIDER_ELECTRON_DEFAULT.json`、`PROVIDER_ELECTRON_TLS12.json`：Token 代码、运行时及 TLS 对照。
- `isolated-provider.mjs.txt`、`fresh-cookie-probe.mjs.txt`、`TLS12_RESULTS.json`：隔离 Provider 的完整成功解析及清理结果。

没有修改生产源码。新增正式自动化测试 0；本轮未运行 `npm run verify`，因为本轮交付是故障定位与联网对照。

## 额外问题（未修复）

- Provider 存活检查只测 /ping，不能证明 Token 实际可生成。
- 超时错误没有保留最后阶段的脱敏 stderr。
- 解析 HTTP 504 会触发前端重复请求，使等待进一步加长。
- 安装版旧 Provider 的监听地址为所有接口；本次隔离测试已使用仅本机监听。生产监听行为没有修改。
