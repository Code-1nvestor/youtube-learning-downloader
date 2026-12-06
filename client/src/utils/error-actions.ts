export interface ErrorGuidance {
  guidance: string;
  settingsLabel?: string;
  settingsTarget?: 'download' | 'network' | 'runtime' | 'update' | 'diagnostics' | 'cookie';
}

export function getErrorGuidance(code: string): ErrorGuidance {
  const actions: Record<string, ErrorGuidance> = {
    RATE_LIMITED: { guidance: 'YouTube 需要确认是本人访问。配置浏览器 Cookie 后再重试。', settingsLabel: '去配置 Cookie', settingsTarget: 'cookie' },
    COOKIE_ERROR: { guidance: '当前 Cookie 无法使用。登录失效时请重新登录；读取失败时可关闭浏览器后重试，或重新导入最新 Cookie 文件。', settingsLabel: '修复 Cookie', settingsTarget: 'cookie' },
    FORMAT_UNAVAILABLE: { guidance: '原画质对应的格式已不可用，请回到首页重新解析并选择格式；不会自动降低画质。' },
    NO_PLAYABLE_FORMATS: { guidance: '请在设置中检查下载引擎，再重新解析视频。', settingsLabel: '检查下载引擎', settingsTarget: 'update' },
    YT_DLP_MISSING: { guidance: '下载核心不可用，请在设置页查看运行环境。', settingsLabel: '检查运行环境', settingsTarget: 'runtime' },
    YT_DLP_OUTDATED: { guidance: '下载核心版本过旧，请先更新 yt-dlp。', settingsLabel: '去更新', settingsTarget: 'update' },
    FFMPEG_MISSING: { guidance: '缺少音视频合并工具，请在设置页查看运行环境。', settingsLabel: '检查运行环境', settingsTarget: 'runtime' },
    DISK_FULL: { guidance: '请清理磁盘空间，或在设置页更换下载目录。', settingsLabel: '更换下载目录', settingsTarget: 'download' },
    PATH_NOT_ALLOWED: { guidance: '当前下载目录或命名规则不可用，请修改下载设置。', settingsLabel: '修改下载设置', settingsTarget: 'download' },
    INVALID_PARAM: { guidance: '当前任务配置无效，请返回首页检查格式、字幕或其他选项后重新创建。' },
    INVALID_STATE: { guidance: '任务状态已经变化，请刷新队列后再执行该操作。' },
    UNKNOWN: { guidance: '可在设置页打开日志目录，帮助定位原因。', settingsLabel: '打开诊断设置', settingsTarget: 'diagnostics' },
    DOWNLOAD_FAILED: { guidance: '可在设置页打开日志目录，帮助定位原因。', settingsLabel: '查看诊断', settingsTarget: 'diagnostics' },
  };
  if (actions[code]) return actions[code];
  if (code === 'NETWORK_ERROR' || code === 'TIMEOUT') {
    return { guidance: '请检查网络、代理或防火墙，然后重试。', settingsLabel: '检查网络与代理', settingsTarget: 'network' };
  }
  return { guidance: '请稍后重试；持续失败时可在设置页查看日志。' };
}
