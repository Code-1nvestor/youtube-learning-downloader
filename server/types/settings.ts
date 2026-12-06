export type ProxyMode = 'auto' | 'manual' | 'direct';

export interface ProxyProfile {
  id: string;
  name: string;
  url: string;
}

/** 用户可在运行时修改并持久化的应用设置。 */
export interface AppSettings {
  downloadPath: string;
  maxConcurrent: number;
  maxRetries: number;
  namingTemplate: string;
  /** 网络请求使用的代理来源。 */
  proxyMode: ProxyMode;
  /** 有序代理候选；直连档固定存在，但不参加自动探测。 */
  proxyProfiles: ProxyProfile[];
  /** 手动选中的稳定档位 ID。自动探测不改写此值。 */
  selectedProxyProfileId: string;
  /** 兼容旧客户端，保存手动选中档位的 URL。 */
  proxyUrl: string;
  /** 温和下载模式总开关 */
  gentleMode: boolean;
  /** 温和模式的单任务限速（MB/s，yt-dlp 字节速率单位） */
  gentleRateLimitMbps: number;
  /** 温和模式任务间冷却时间（秒） */
  gentleCooldownSeconds: number;
  /** 温和模式单次批量任务上限 */
  gentleBatchLimit: number;
}

export interface AppSettingsStatus extends AppSettings {
  /** 数据库不可用时设置仅在本次运行中生效。 */
  persistent: boolean;
}

export type UpdateAppSettingsInput = Partial<AppSettings>;

export const DEFAULT_GENTLE_SETTINGS = {
  gentleMode: true,
  gentleRateLimitMbps: 2,
  gentleCooldownSeconds: 30,
  gentleBatchLimit: 20,
} as const;

export type GentleSettings = Pick<
  AppSettings,
  'gentleMode' | 'gentleRateLimitMbps' | 'gentleCooldownSeconds' | 'gentleBatchLimit'
>;
