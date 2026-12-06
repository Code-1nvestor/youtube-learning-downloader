# 多代理档位验收记录（2026-10-18）

## 范围与重复开发核对

已完整阅读 docs/PROXY_AUTO_SWITCH_PROPOSAL.md。复用此前未发布的三模式设置、界面和网络参数注入；系统代理读取退出当前实现，改为 auto/manual/direct。未修改版本号、打包、安装或操作实际 Cookie。旧工作区其他改动保留，不算本任务产物。

设计调整已在实施前说明：档位增加稳定 ID；保留三模式入口，直连是固定档位但不进入自动候选；旧地址保留为默认档并补充不重复的常用档；使用系统 curl；成功出口缓存 60 秒，但新操作仍检查端口。端口失败时明确记录出口不可达且未执行，避免伪造第二阶段请求。

## 第 6 节逐条验收

场景 1–6 的可重复自动化演示见 tests/proxy-auto-acceptance.test.ts：经过真实 HTTP 路由、设置服务和代理选择逻辑，远程视频信息使用受控替身。不能将受控解析成功说成真实 YouTube 解析成功。

| 场景 | 自测结果与证据 | 真实环境限制 |
|---|---|---|
| 1 Clash 单独运行 | 模拟 7890 可用，HTTP 200，yt-dlp 参数使用 7890，日志有切换记录；通过 | 未启动实际 Clash 做完整联网解析 |
| 2 v2rayN 单独运行 | 模拟 10808 可用，跳过 7890，HTTP 200，日志有切换记录；通过 | 真实 10808 的 TCP 和 YouTube 204 已通过；匿名视频解析被人机验证阻止 |
| 3 两者关闭 | 模拟两个端口关闭，HTTP 502，明确“所有代理档位均不可用”，两档记录 TCP 失败和出口不可达/未执行，yt-dlp 调用 0 次；通过 | 未关闭用户正在使用的代理；隔离 UI 截图见 UI_ALL_UNAVAILABLE.png |
| 4 旧配置迁移 | 临时真实 SQLite 中旧 proxyUrl 自动迁移成“默认”，auto 模式，关闭数据库再打开仍保留，无重复；通过 | 没有改动用户正式数据库 |
| 5 手动指定 | TCP 和出口探测调用均为 0，直接使用选中地址；实际进程连接错误映射 HTTP 502 和明确代理错误；通过 | 采用可控进程错误替身 |
| 6 直连 | 出口成功后无 --proxy，带 --ignore-config，隔离继承代理；通过 | 实际本地 TCP/curl/HTTP 代理及直连 204 联调通过；当前真实 YouTube 直连超时 |
| 7 全套回归 | 最终 npm run verify 原始输出保存在 VERIFY.log.txt，以退出码和最终报告为准 | 包含 tests/ 全套，不执行安装打包 |

最终专项检查 29/29 通过，包括默认端口一致性、证书错误、缓存失效、并发探测、旧请求不覆盖新配置和真实本地 curl 联调。

## 真实网络探测

LIVE_RESULTS.json：Clash 7890 无监听；v2rayN 10808 端口及 YouTube 出口验证通过（约 404ms），自动选择 10808，日志有切换记录；直连超时。匿名视频解析失败代码 RATE_LIMITED，提示 YouTube 人机验证。未读取实际 Cookie，未下载媒体。因此场景 1/2 的真实视频解析成功验收尚未全部完成。

## 界面演示

隔离配置下验证了档位排序、手动选择保存、添加/删除临时档位、空地址阻止保存、全失败提示及各阶段详情。截图中的 Clash 使用 17890 是为了触发隔离模拟失败，不代表修改实际 Clash 监听地址。界面测试服务和临时页面已关闭。

## 本次变更文件

以下路径均相对于项目根目录；一些文件同时保留本任务前已有改动。

- README.md：新功能说明、迁移及使用步骤。
- server/core/proxy-settings.ts：档位校验、兼容规范化及迁移规则。
- server/core/proxy-probe.ts：TCP 与 curl 出口验证。
- server/services/proxy.service.ts：模式选择、缓存、日志、状态、并发隔离。
- server/types/settings.ts、server/config.ts：设置类型和默认值。
- server/services/settings.service.ts：持久化及事务迁移。
- server/routes/settings.ts：设置字段与状态刷新接口。
- server/services/backup.service.ts：备份兼容和校验。
- server/types/runtime.ts：代理状态与探测阶段类型。
- server/index.ts、server/app.ts：生产依赖接线与启动探测。
- server/services/connectivity.service.ts：连接诊断代理信息。
- server/core/process.ts：子进程环境注入。
- server/core/yt-dlp-network.ts：操作级代理快照与直连环境隔离。
- server/core/yt-dlp-errors.ts、server/core/yt-dlp.service.ts：代理错误归类，避免无效 Cookie 重试。
- server/services/download.service.ts、server/services/subtitle.service.ts、server/services/browser-cookie-snapshot.ts：统一异步代理选择和失败报告。
- client/src/api.ts、client/src/pages/Settings.tsx：档位编辑、模式、当前状态和探测结果。
- desktop/diagnostics.cjs：脱敏诊断状态。
- tests/settings.service.test.ts、tests/backup.service.test.ts：迁移及设置校验。
- tests/proxy.service.test.ts、tests/proxy-probe.test.ts、tests/proxy-auto-acceptance.test.ts：选择、两阶段、场景验收。
- tests/app.e2e.test.ts、tests/connectivity.service.test.ts：接口和诊断集成。
- tests/yt-dlp-network.test.ts、tests/yt-dlp-errors.test.ts、tests/yt-dlp-authentication.test.ts：参数、错误及认证边界。
- tests/process-environment.test.ts、tests/download.service.test.ts、tests/subtitle.service.test.ts、tests/browser-cookie-snapshot.test.ts：进程与调用链验证。
- tests/diagnostics.test.ts：诊断字段及脱敏。
- 删除旧未跟踪文件 server/core/windows-system-proxy.ts：本期排除系统注册表读取。
- .diagnostics/proxy-auto-20261017/：本次隔离验收脚本 live-check.ts.txt、ui-fixture.ts.txt、截图、LIVE_RESULTS.json、本报告及最终 VERIFY.log.txt。

## 原理小结

端口探测像确认管道阀门是否打开，出口探测像确认水能否真的流到目的地：前者通过不代表后者通过。每次操作固定使用选定地址，避免解析一半突然换路。迁移则把旧的一条地址转换为新档位结构，并用数据库事务保证一组设置同时保存或同时撤销。

实现参考：[curl 代理端口规则](https://curl.se/docs/manpage.html#--proxy)、[Python 代理环境与系统回退](https://docs.python.org/3.13/library/urllib.request.html)。
