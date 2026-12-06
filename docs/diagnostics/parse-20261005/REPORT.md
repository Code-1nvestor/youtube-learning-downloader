# 0.25.1 视频解析排查记录

日期：2026-10-05。范围：安装版、发布资源、本机日志、匿名联网对照及相关离线测试。未修改应用源码、安装文件、版本号、用户设置或登录状态。

## 当前结论与边界

已确认两种失败：本机强制直连 YouTube 会连接超时；通过本机现有代理能连接 YouTube，但匿名解析被 YouTube 的人机验证拒绝。新版引擎的匿名对照同样被拒绝，不能把故障归因于旧引擎，也不能承诺仅更新即可恢复。

用户提供的原始错误是安装目录内 yt-dlp 执行超过 60000ms。尚未收到原视频链接，也未获准使用已保存 Cookie。因而尚不能确定原始超时具体发生在连接、Cookie 回退、Token 请求还是 JavaScript 挑战阶段。

特别注意：启动日志的“直连”仅表示应用内没有保存代理。yt-dlp 自身可以读取 Windows 系统代理。当前正常权限的诊断进程能检测到系统代理，因此“应用代理为空”不能单独证明用户原请求没有经过代理。

## 已验证的证据

所有联网解析均使用应用的官方测试链接 <MEDIA_URL> ，没有使用 Cookie，没有下载视频媒体。

| 对照 | 结果 | 含义 |
| --- | --- | --- |
| 安装版与 release/win-unpacked | app.asar、生产后端、yt-dlp、Deno、Provider 清单 SHA-256 一致；版本 0.25.1 | 未发现装错版本或发布资源错配 |
| 已运行后端 /api/health 与 Provider /ping | 后端正常，yt-dlp 2026.07.04，Deno 2.9.5，Provider 1.3.2 | 本地服务存活；不能证明外网或 Token 生成成功 |
| 强制直连 YouTube HTTP | 12 秒连接超时，HTTP 000 | 此网络路径不可用 |
| 经 http://127.0.0.1:10808 的 YouTube HTTP | HTTP 200，约 1.18 秒 | 本机现有 v2rayN/xray 代理可达 YouTube 网页 |
| 安装引擎，强制直连，mweb + Provider | 网页连接每次 20 秒超时并重试，超过应用 60 秒预算 | 可以复现连接阶段耗尽解析预算 |
| 安装引擎，经上述代理，mweb + Provider | 约 6.0 秒返回 LOGIN_REQUIRED / Sign in to confirm you're not a bot | 网络可达后仍受到匿名身份限制；没有取得格式列表 |
| 官方 2026.08.19，经上述代理，mweb + Provider | 约 6.0 秒，同样要求人机验证 | 更新稳定引擎没有解决本次匿名限制 |
| 官方 2026.08.19，经上述代理，默认客户端 | 约 4.4 秒，同样要求人机验证 | 移除应用的 mweb/Provider 参数也没有解决匿名限制 |

独立新版引擎下载自官方发布页，执行前与官方 SHA2-256SUMS 核对一致，SHA-256 为 66674953fe251b89f4d08c5f0e35e0728679bd67ab3d7d05c0562af101dd3e7a。

最初沙箱中的 WinError 10013 不是桌面软件故障证据；上表的联网结论来自正常网络权限的对照。

## 与超时有关的代码行为

- server/config.ts:53 与 server/core/yt-dlp.service.ts:290：每个解析子进程预算 60000ms。与 Provider 冷启动的 60 秒是两个独立计时器。
- server/core/yt-dlp.service.ts:321、332、522：匿名遇到可回退错误才改用 Cookie；TIMEOUT 不触发 Cookie 回退。Cookie 回退保持相同的 mweb/Provider 访问方式。
- client/src/api.ts:278、290、304 与 server/types/errors.ts:73：TIMEOUT 返回 HTTP 504，首页 GET 请求会再重试两次。因此一次操作可能等待约 183 秒；如果先匿名失败再 Cookie 超时，可能更久。
- server/core/process.ts:108 与 server/app.ts:145：超时错误没有保留已收集的 stderr，生产响应又隐藏 details；现有日志无法反查超时前最后一个请求阶段。
- Provider 的 /ping 只验证本地服务存活。其外网 axios 请求缺少 timeout，插件 /get_pot 单次预算 20 秒。它是潜在阻塞来源，但本次匿名对照在 LOGIN_REQUIRED 阶段结束，未证实它造成用户原始超时。

## 解决步骤与成功标志

1. 保持本机 v2rayN 正常运行，在下载器“设置 → 网络与连接测试”保存 http://127.0.0.1:10808，然后测试连接。风险：后续软件请求将走该代理；退出代理软件后此地址会不可用。成功标志：连接测试通过。若迅速提示人机验证，说明网络已到达 YouTube，仍需处理身份限制。
2. 在“设置 → Cookie 配置”重新打开专用登录窗口，确认 YouTube 已登录并能播放目标视频；关闭专用窗口，再点“专用窗口已关闭，完成授权”和“测试当前配置”。风险：这一步会刷新应用的登录凭据，并以该身份访问 YouTube。成功标志：当前配置测试通过。未通过时保留具体错误，不能凭猜测重复刷新。
3. 回首页解析原视频。成功标志：出现标题和实际可用格式列表，不再出现 60000ms 超时。该步骤尚未替用户执行或验证。

长期代码修复建议仅限与本故障有关的范围：超时保留脱敏 stderr 和身份/请求阶段；首页避免对已经耗尽预算的解析 504 自动执行两轮；为外网、Token 请求配置明确的时限；将 Provider 存活状态与真正 Token 可用性区分。单纯把 60 秒改得更长不足以解决网络或身份限制。

## 测试与下一步

相关现有离线测试通过 14/14；新增测试 0；npm run verify 未执行，本轮为排查而非代码开发。

下一步需要原视频链接及明确的 Cookie 使用授权，才能对原失败场景定位最后卡住的步骤。授权前不读取或使用已保存 Cookie。

参考：[官方 2026.08.19 发布记录](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.08.19)、[官方 EJS 文档](https://github.com/yt-dlp/yt-dlp/wiki/EJS)、[Provider 官方说明](https://github.com/Brainicism/bgutil-ytdlp-pot-provider)。
