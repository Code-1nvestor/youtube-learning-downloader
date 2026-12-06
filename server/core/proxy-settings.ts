import { AppError } from '../types/errors.ts';
import type { AppSettings, ProxyMode, ProxyProfile } from '../types/settings.ts';

export type ProxySettings = Pick<AppSettings,
  'proxyMode' | 'proxyProfiles' | 'selectedProxyProfileId' | 'proxyUrl'>;

export interface ProxySettingsInput {
  proxyMode?: unknown;
  proxyProfiles?: unknown;
  selectedProxyProfileId?: unknown;
  proxyUrl?: unknown;
}

const DIRECT_PROFILE: ProxyProfile = { id: 'direct', name: '直连', url: '' };
const BUILTIN_PROFILES: readonly ProxyProfile[] = [
  { id: 'clash', name: 'Clash', url: 'http://127.0.0.1:7890' },
  { id: 'v2rayn', name: 'v2rayN', url: 'http://127.0.0.1:10808' },
];

export function validateProxyUrl(value: unknown): string {
  if (typeof value !== 'string') throw new AppError('INVALID_PARAM', '代理地址必须是文本');
  const url = value.trim();
  if (!url) return '';
  if (url.length > 2048 || /[\s\\]/.test(url)) {
    throw new AppError('INVALID_PARAM', '代理地址格式不正确或超过 2048 个字符');
  }
  let parsed: URL;
  try { parsed = new URL(url); } catch {
    throw new AppError('INVALID_PARAM', '代理地址格式不正确');
  }
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new AppError('INVALID_PARAM', '代理地址仅支持 http、https、socks5 或 socks5h 主机地址');
  }
  if (parsed.username || parsed.password) {
    throw new AppError('INVALID_PARAM', '为避免明文泄露，代理地址不能包含账号或密码');
  }
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    throw new AppError('INVALID_PARAM', '代理地址不能包含路径、查询参数或锚点');
  }
  return url;
}

function urlKey(url: string): string {
  return url ? new URL(url).href : '';
}

function validateMode(value: unknown): ProxyMode {
  if (value === 'system') return 'auto'; // 未发布的旧实现只迁移，不再访问系统设置。
  if (value !== 'auto' && value !== 'manual' && value !== 'direct') {
    throw new AppError('INVALID_PARAM', '代理模式仅支持自动、手动或直连');
  }
  return value;
}

function validateProfiles(value: unknown): ProxyProfile[] {
  if (!Array.isArray(value) || value.length > 20
    || (value.length === 20 && !value.some(profile => profile?.id === 'direct'))) {
    throw new AppError('INVALID_PARAM', '代理档位必须是列表，最多保存 20 个档位');
  }
  const ids = new Set<string>();
  const urls = new Set<string>();
  const profiles: ProxyProfile[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some(key => !['id', 'name', 'url'].includes(key))) {
      throw new AppError('INVALID_PARAM', '代理档位必须包含 id、名称和地址');
    }
    const profile = item as Record<string, unknown>;
    if (typeof profile.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(profile.id)
      || ids.has(profile.id)) {
      throw new AppError('INVALID_PARAM', '代理档位 ID 无效或重复');
    }
    if (typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 40
      || /[\u0000-\u001f\u007f]/.test(profile.name)) {
      throw new AppError('INVALID_PARAM', '代理档位名称不能为空，且不能超过 40 个字符或包含控制字符');
    }
    const url = validateProxyUrl(profile.url);
    if (profile.id === 'direct') {
      if (url || profile.name !== '直连') {
        throw new AppError('INVALID_PARAM', '内置直连档位不可修改');
      }
    } else if (!url) {
      throw new AppError('INVALID_PARAM', '代理档位地址不能为空，请使用内置直连档位');
    }
    if (urls.has(urlKey(url))) throw new AppError('INVALID_PARAM', '代理档位地址重复');
    ids.add(profile.id);
    urls.add(urlKey(url));
    profiles.push({ id: profile.id, name: profile.name.trim(), url });
  }
  return [...profiles.filter(profile => profile.id !== 'direct'), { ...DIRECT_PROFILE }];
}

/** Normalize old scalar settings once, or strictly validate the new profile-based form. */
export function normalizeProxySettings(input: ProxySettingsInput): ProxySettings {
  if (input.proxyProfiles === undefined) {
    const url = validateProxyUrl(input.proxyUrl === undefined ? '' : input.proxyUrl);
    const profiles: ProxyProfile[] = url ? [{ id: 'default', name: '默认', url }] : [];
    for (const profile of BUILTIN_PROFILES) {
      if (!profiles.some(item => urlKey(item.url) === urlKey(profile.url))) profiles.push({ ...profile });
    }
    profiles.push({ ...DIRECT_PROFILE });
    if (input.proxyMode !== undefined) validateMode(input.proxyMode);
    const mode: ProxyMode = url || input.proxyMode === 'system' || input.proxyMode === 'auto' ? 'auto' : 'direct';
    return {
      proxyMode: mode,
      proxyProfiles: profiles,
      selectedProxyProfileId: url ? 'default' : 'direct',
      proxyUrl: url,
    };
  }
  const profiles = validateProfiles(input.proxyProfiles);
  const mode = validateMode(input.proxyMode);
  if (typeof input.selectedProxyProfileId !== 'string') {
    throw new AppError('INVALID_PARAM', '请选择手动使用的代理档位');
  }
  const selected = profiles.find(profile => profile.id === input.selectedProxyProfileId);
  if (!selected) throw new AppError('INVALID_PARAM', '选中的代理档位不存在');
  return {
    proxyMode: mode === 'manual' && selected.id === 'direct' ? 'direct' : mode,
    proxyProfiles: profiles,
    selectedProxyProfileId: selected.id,
    proxyUrl: selected.url,
  };
}

/** Preserve address-only requests from older clients while modern clients select stable IDs. */
export function updateProxySettings(current: ProxySettings, input: ProxySettingsInput): ProxySettings {
  if (Object.hasOwn(input, 'proxyUrl') && !Object.hasOwn(input, 'proxyProfiles')
    && !Object.hasOwn(input, 'selectedProxyProfileId')) {
    const url = validateProxyUrl(input.proxyUrl);
    const profiles = current.proxyProfiles.map(profile => ({ ...profile }));
    let selectedId = 'direct';
    if (url) {
      const matching = profiles.find(profile => urlKey(profile.url) === urlKey(url));
      selectedId = matching?.id ?? 'default';
      if (!matching) {
        const index = profiles.findIndex(profile => profile.id === 'default');
        const profile = { id: 'default', name: '默认', url };
        if (index >= 0) profiles[index] = profile;
        else profiles.unshift(profile);
      }
    }
    return normalizeProxySettings({
      proxyProfiles: profiles,
      selectedProxyProfileId: selectedId,
      proxyMode: Object.hasOwn(input, 'proxyMode') ? input.proxyMode : (url ? 'manual' : 'direct'),
    });
  }
  return normalizeProxySettings({ ...current, ...input });
}
