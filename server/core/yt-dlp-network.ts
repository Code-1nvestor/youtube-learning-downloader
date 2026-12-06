import type { CookieArg } from '../types/auth.ts';
import type { AppError } from '../types/errors.ts';

/** 执行入口先等待代理解析，再把本次地址快照交给同步参数构建器。 */
export type ProxyUrlProvider = () => string | undefined | Promise<string | undefined>;
export type ProxyFailureReporter = (proxyUrl: string, error: AppError) => void;

/**
 * 构建所有 yt-dlp 调用共用的网络参数。
 * 空字符串通过子进程环境确保直连，不在命令行添加代理参数。
 */
export function getYtDlpNetworkArgs(
  proxy?: string | (() => string | undefined),
  getCookieArg?: () => CookieArg | undefined,
): string[] {
  const args: string[] = [];
  const proxyUrl = typeof proxy === 'function' ? proxy() : proxy;
  if (proxyUrl?.trim()) args.push('--proxy', proxyUrl.trim());
  // Direct routing must also ignore a user yt-dlp config that might set a proxy.
  else if (proxyUrl !== undefined) args.push('--ignore-config');

  const cookieArg = getCookieArg?.();
  if (cookieArg) args.push(cookieArg.flag, cookieArg.value);
  return args;
}

/** 隔离外部代理设置；no_proxy=* 同时阻止 Python 回退读取 Windows 系统代理。 */
export function getYtDlpProcessEnv(
  proxyUrl?: string,
  inherited: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv | undefined {
  if (proxyUrl === undefined) return undefined;
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !/_proxy$/i.test(key)));
  if (!proxyUrl.trim()) env.no_proxy = '*';
  return env;
}

/** 把网络参数插到最后一个 URL 参数之前。 */
export function injectYtDlpNetworkArgs(
  args: string[],
  proxy?: string | (() => string | undefined),
  getCookieArg?: () => CookieArg | undefined,
): string[] {
  const networkArgs = getYtDlpNetworkArgs(proxy, getCookieArg);
  if (networkArgs.length === 0) return args;
  if (args.length === 0) return networkArgs;
  return [...args.slice(0, -1), ...networkArgs, args[args.length - 1]!];
}
