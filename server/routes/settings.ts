import { Router } from 'express';
import type { SettingsService } from '../services/settings.service.ts';
import type { QueueService } from '../services/queue.service.ts';
import type { SubtitleService } from '../services/subtitle.service.ts';
import type { UpdateAppSettingsInput } from '../types/settings.ts';
import type { NetworkProxyStatus } from '../types/runtime.ts';
import { AppError } from '../types/errors.ts';
import { ok } from '../types/result.ts';

export function createSettingsRouter(
  settingsService: SettingsService,
  queueService: QueueService,
  subtitleService: SubtitleService,
  getProxyStatus?: (force?: boolean) => Promise<NetworkProxyStatus>,
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json(ok(settingsService.getStatus()));
  });

  router.get('/proxy-status', async (req, res, next) => {
    try {
      if (getProxyStatus) {
        res.json(ok(await getProxyStatus(req.query.refresh === '1')));
        return;
      }
      const { proxyMode, proxyUrl } = settingsService.getSettings();
      const status: NetworkProxyStatus = {
        mode: proxyMode,
        source: proxyMode,
        url: proxyMode === 'manual' ? proxyUrl : '',
        available: proxyMode !== 'auto',
        ...(proxyMode === 'auto' ? { message: '代理不可用：自动探测尚未配置，请检查代理软件或选择手动档位。' } : {}),
      };
      res.json(ok(status));
    } catch (error) {
      next(error);
    }
  });

  router.put('/', (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw new AppError('INVALID_PARAM', '设置请求体必须是 JSON 对象');
    }
    const allowedKeys = new Set([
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
    ]);
    const unknownKeys = Object.keys(req.body as Record<string, unknown>)
      .filter((key) => !allowedKeys.has(key));
    if (unknownKeys.length > 0) {
      throw new AppError('INVALID_PARAM', `不支持的设置字段: ${unknownKeys.join(', ')}`);
    }

    const status = settingsService.update(req.body as UpdateAppSettingsInput);
    const settings = settingsService.getSettings();
    queueService.updateOptions(settings);
    subtitleService.updateOutputRoot(settings.downloadPath);
    res.json(ok(status));
  });

  return router;
}
