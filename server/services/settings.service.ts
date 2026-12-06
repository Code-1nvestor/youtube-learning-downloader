import fs from 'node:fs';
import path from 'node:path';
import { normalizeProxySettings, updateProxySettings, type ProxySettings, type ProxySettingsInput } from '../core/proxy-settings.ts';
import type { DbContext } from '../db/database.ts';
import { AppError } from '../types/errors.ts';
import type {
  AppSettings,
  AppSettingsStatus,
  GentleSettings,
  UpdateAppSettingsInput,
} from '../types/settings.ts';
import { DEFAULT_GENTLE_SETTINGS } from '../types/settings.ts';

export const SETTING_KEYS = [
  'downloadPath',
  'maxConcurrent',
  'maxRetries',
  'namingTemplate',
  'proxyMode',
  'proxyUrl',
  'proxyProfiles',
  'selectedProxyProfileId',
  'gentleMode',
  'gentleRateLimitMbps',
  'gentleCooldownSeconds',
  'gentleBatchLimit',
] as const;
const ALLOWED_TEMPLATE_TOKENS = new Set([
  'course',
  'date',
  'num',
  'title',
  'quality',
  'ext',
]);

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class SettingsService {
  private settings: AppSettings;
  private readonly db: DbContext | null;

  constructor(
    defaults: Omit<AppSettings, keyof GentleSettings | keyof ProxySettings>
      & Partial<GentleSettings> & ProxySettingsInput,
    db: DbContext | null = null,
  ) {
    this.db = db;
    const validatedDefaults = this.validate({
      ...DEFAULT_GENTLE_SETTINGS,
      ...defaults,
      ...normalizeProxySettings(defaults),
    });
    const persisted = this.loadPersisted(validatedDefaults);
    try {
      this.ensureDownloadPath(persisted.downloadPath);
      this.settings = persisted;
    } catch (error) {
      console.warn(
        `[settings] 已保存的下载目录不可用，回退到默认目录: ${validatedDefaults.downloadPath}; 原因: ${formatError(error)}`,
      );
      this.ensureDownloadPath(validatedDefaults.downloadPath);
      this.settings = { ...persisted, downloadPath: validatedDefaults.downloadPath };
    }
  }

  getStatus(): AppSettingsStatus {
    return { ...this.getSettings(), persistent: this.db !== null };
  }

  getSettings(): AppSettings {
    return { ...this.settings, proxyProfiles: this.settings.proxyProfiles.map(profile => ({ ...profile })) };
  }

  update(input: UpdateAppSettingsInput): AppSettingsStatus {
    const next = this.validate({
      ...this.settings,
      ...input,
      ...updateProxySettings(this.settings, input),
    });
    this.ensureDownloadPath(next.downloadPath);

    if (this.db) {
      try {
        this.db.db.exec('BEGIN IMMEDIATE');
        const updatedAt = new Date().toISOString();
        for (const key of SETTING_KEYS) {
          this.db.stmts.upsertSetting.run(key, JSON.stringify(next[key]), updatedAt);
        }
        this.db.db.exec('COMMIT');
      } catch (error) {
        try {
          this.db.db.exec('ROLLBACK');
        } catch {
          // 如果 BEGIN 本身失败，则没有事务可回滚。
        }
        throw new AppError('UNKNOWN', '设置保存失败，请查看后端日志', {
          cause: error instanceof Error ? error.message : String(error),
        });
      }
    }

    this.settings = next;
    return this.getStatus();
  }

  private loadPersisted(defaults: AppSettings): AppSettings {
    if (!this.db) return defaults;

    let current = defaults;
    const persisted: Record<string, unknown> = {};
    const foundKeys = new Set<string>();
    try {
      const rows = this.db.stmts.getSettings.all() as Array<{ key: string; value: string }>;
      for (const row of rows) {
        if (!SETTING_KEYS.includes(row.key as (typeof SETTING_KEYS)[number])) continue;
        foundKeys.add(row.key);
        try {
          persisted[row.key] = JSON.parse(row.value) as unknown;
        } catch (error) {
          console.warn(
            `[settings] 忽略无效的持久化设置 ${row.key}: JSON 内容无法读取`,
          );
        }
      }
    } catch (error) {
      console.error(
        `[settings] 读取持久化设置失败，将使用默认值: ${formatError(error)}`,
      );
      return defaults;
    }
    for (const [key, value] of Object.entries(persisted)) {
      if (['proxyMode', 'proxyProfiles', 'selectedProxyProfileId', 'proxyUrl'].includes(key)) continue;
      try {
        current = this.validate({ ...current, [key]: value });
      } catch (error) {
        console.warn(`[settings] 忽略无效的持久化设置 ${key}: ${formatError(error)}`);
      }
    }
    if (foundKeys.size === 0) return current;
    try {
      if (['proxyMode', 'proxyProfiles', 'selectedProxyProfileId', 'proxyUrl']
        .some(key => foundKeys.has(key) && !Object.hasOwn(persisted, key))) {
        throw new AppError('INVALID_PARAM', '已保存的代理配置存在无法读取的字段');
      }
      const hasProfiles = foundKeys.has('proxyProfiles');
      if (hasProfiles && persisted.proxyProfiles === undefined) {
        throw new AppError('INVALID_PARAM', '已保存的代理档位无法读取');
      }
      const proxy = normalizeProxySettings(hasProfiles ? {
        proxyProfiles: persisted.proxyProfiles,
        selectedProxyProfileId: persisted.selectedProxyProfileId,
        proxyMode: persisted.proxyMode,
        proxyUrl: persisted.proxyUrl,
      } : {
        proxyMode: persisted.proxyMode === undefined ? 'direct' : persisted.proxyMode,
        proxyUrl: persisted.proxyUrl === undefined ? '' : persisted.proxyUrl,
      });
      if (!hasProfiles || persisted.proxyMode === 'system') this.persistProxyMigration(proxy);
      return { ...current, ...proxy };
    } catch (error) {
      console.warn(`[settings] 已保存的代理配置无效，暂用默认配置，原记录保留: ${formatError(error)}`);
      return current;
    }
  }

  private persistProxyMigration(proxy: ProxySettings): void {
    if (!this.db) return;
    try {
      this.db.db.exec('BEGIN IMMEDIATE');
      const updatedAt = new Date().toISOString();
      for (const [key, value] of Object.entries(proxy)) {
        this.db.stmts.upsertSetting.run(key, JSON.stringify(value), updatedAt);
      }
      this.db.db.exec('COMMIT');
    } catch (error) {
      try { this.db.db.exec('ROLLBACK'); } catch { /* BEGIN 失败时没有事务。 */ }
      console.warn(`[settings] 代理档位迁移暂未保存，原记录保留，下次启动重试: ${formatError(error)}`);
    }
  }

  private validate(settings: AppSettings): AppSettings {
    const downloadPath = this.validateDownloadPath(settings.downloadPath);
    const maxConcurrent = this.validateMaxConcurrent(settings.maxConcurrent);
    const maxRetries = this.validateMaxRetries(settings.maxRetries);
    const namingTemplate = this.validateNamingTemplate(settings.namingTemplate);
    const proxy = normalizeProxySettings(settings);
    const gentleMode = this.validateGentleMode(settings.gentleMode);
    const gentleRateLimitMbps = this.validateGentleRateLimitMbps(settings.gentleRateLimitMbps);
    const gentleCooldownSeconds = this.validateGentleCooldownSeconds(settings.gentleCooldownSeconds);
    const gentleBatchLimit = this.validateGentleBatchLimit(settings.gentleBatchLimit);
    return {
      downloadPath,
      maxConcurrent,
      maxRetries,
      namingTemplate,
      ...proxy,
      gentleMode,
      gentleRateLimitMbps,
      gentleCooldownSeconds,
      gentleBatchLimit,
    };
  }

  private validateGentleMode(value: unknown): boolean {
    if (typeof value !== 'boolean') {
      throw new AppError('INVALID_PARAM', '温和下载模式开关必须是布尔值');
    }
    return value;
  }

  private validateGentleRateLimitMbps(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 10) {
      throw new AppError('INVALID_PARAM', '温和模式限速必须是 1 到 10 之间的整数');
    }
    return value;
  }

  private validateGentleCooldownSeconds(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 10 || value > 300) {
      throw new AppError('INVALID_PARAM', '温和模式冷却时间必须是 10 到 300 之间的整数');
    }
    return value;
  }

  private validateGentleBatchLimit(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50) {
      throw new AppError('INVALID_PARAM', '温和模式批量上限必须是 1 到 50 之间的整数');
    }
    return value;
  }

  private validateDownloadPath(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new AppError('INVALID_PARAM', '下载目录不能为空');
    }
    const trimmed = value.trim();
    if (!path.isAbsolute(trimmed)) {
      throw new AppError('PATH_NOT_ALLOWED', '下载目录必须是绝对路径');
    }
    return path.resolve(trimmed);
  }

  private validateMaxConcurrent(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 8) {
      throw new AppError('INVALID_PARAM', '并发下载数必须是 1 到 8 之间的整数');
    }
    return value;
  }

  private validateMaxRetries(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 5) {
      throw new AppError('INVALID_PARAM', '自动重试次数必须是 0 到 5 之间的整数');
    }
    return value;
  }

  private validateNamingTemplate(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > 240) {
      throw new AppError('INVALID_PARAM', '命名规则不能为空，且不能超过 240 个字符');
    }
    const template = value.trim();
    if (path.win32.isAbsolute(template) || path.posix.isAbsolute(template)) {
      throw new AppError('PATH_NOT_ALLOWED', '命名规则必须是下载目录内的相对路径');
    }
    if (template.split(/[\\/]+/).some((segment) => segment === '..')) {
      throw new AppError('PATH_NOT_ALLOWED', '命名规则不能包含上级目录“..”');
    }
    const tokens = [...template.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]);
    if (tokens.some((token) => !token || !ALLOWED_TEMPLATE_TOKENS.has(token))) {
      throw new AppError('INVALID_PARAM', '命名规则包含不支持的变量');
    }
    if (!template.includes('{title}') || !template.includes('{ext}')) {
      throw new AppError('INVALID_PARAM', '命名规则必须包含 {title} 和 {ext}');
    }
    return template;
  }

  private ensureDownloadPath(downloadPath: string): void {
    try {
      fs.mkdirSync(downloadPath, { recursive: true });
      fs.accessSync(downloadPath, fs.constants.W_OK);
    } catch (error) {
      throw new AppError('PATH_NOT_ALLOWED', '下载目录无法创建或没有写入权限', {
        downloadPath,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
