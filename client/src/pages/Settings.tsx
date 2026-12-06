/**
 * Settings.tsx - 设置页
 *
 * 功能：
 * - 主题切换（亮色/暗色/跟随系统）
 * - Cookie 配置（解除 YouTube 机器人验证）
 * - 下载设置（环境变量配置说明）
 */

import { useState, useEffect } from 'react';
import {
  api,
  ApiError,
  type AppSettingsStatus,
  type CookieStatus,
  type ConnectivityStatus,
  type HealthStatus,
  type NetworkProxyMode,
  type NetworkProxyStatus,
  type ProxyProfile,
  type YtDlpUpdateStatus,
} from '../api';
import { useStore } from '../store';
import { useTheme, type ThemeMode } from '../hooks/useTheme';
import { useAppVersion } from '../hooks/useAppVersion';

export function Settings() {
  const { cookieStatus, setCookieStatus, notify, settingsTarget, clearSettingsTarget } = useStore();
  const [loading, setLoading] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [testingCookie, setTestingCookie] = useState(false);
  const [importingSnapshot, setImportingSnapshot] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [authWindowOpen, setAuthWindowOpen] = useState(false);
  const [cookieConnectivity, setCookieConnectivity] = useState<ConnectivityStatus | null>(null);

  // 初始加载 Cookie 状态
  useEffect(() => {
    api.getCookieStatus().then(setCookieStatus).catch(() => {});
    api.getHealth().then(setHealth).catch(() => {});
  }, [setCookieStatus]);

  useEffect(() => {
    if (!settingsTarget) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`settings-${settingsTarget}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
      clearSettingsTarget();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [settingsTarget, clearSettingsTarget]);

  const refreshStatus = async () => {
    try {
      const status = await api.getCookieStatus();
      setCookieStatus(status);
    } catch {
      // 忽略
    }
  };

  const handleBrowserConfig = async (browser: string) => {
    setLoading(true);
    try {
      const status = await api.setCookieBrowser(browser);
      setCookieStatus(status);
      setCookieConnectivity(null);
      notify('Cookie 已配置为从浏览器读取；建议测试当前配置');
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : '配置失败';
      notify(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleClear = async () => {
    setLoading(true);
    try {
      const status = await api.clearCookie();
      setCookieStatus(status);
      setCookieConnectivity(null);
      notify('Cookie 已清除');
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : '清除失败';
      notify(msg);
    } finally {
      setLoading(false);
    }
  };

  const importChromeSnapshot = async () => {
    setImportingSnapshot(true);
    setCookieConnectivity(null);
    try {
      const status = await api.importChromeCookieSnapshot();
      setCookieStatus(status);
      notify('Chrome Cookie 快照已导入；以后解析和下载不需要一直关闭 Chrome');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'Chrome Cookie 快照导入失败');
      await refreshStatus();
    } finally {
      setImportingSnapshot(false);
    }
  };

  const startYoutubeAuth = async () => {
    if (!window.desktop) {
      notify('专用 Chrome 授权仅在桌面版可用');
      return;
    }
    setAuthorizing(true);
    try {
      await window.desktop.startYoutubeAuth();
      setAuthWindowOpen(true);
      notify('专用 Chrome 已打开；登录 YouTube 后请关闭该窗口，再回到这里完成授权');
    } catch (error) {
      notify(error instanceof Error ? error.message : '专用 Chrome 启动失败');
    } finally {
      setAuthorizing(false);
    }
  };

  const completeYoutubeAuth = async () => {
    if (!window.desktop) return;
    setAuthorizing(true);
    setCookieConnectivity(null);
    try {
      const status = await window.desktop.completeYoutubeAuth();
      setCookieStatus(status);
      setAuthWindowOpen(false);
      notify('YouTube 登录状态已安全保存；日常 Chrome 无需关闭');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'YouTube 授权保存失败');
    } finally {
      setAuthorizing(false);
    }
  };

  const cancelYoutubeAuth = async () => {
    if (!window.desktop) return;
    setAuthorizing(true);
    try {
      await window.desktop.cancelYoutubeAuth();
      setAuthWindowOpen(false);
    } finally {
      setAuthorizing(false);
    }
  };

  const testCookieConfiguration = async () => {
    setTestingCookie(true);
    setCookieConnectivity(null);
    try {
      setCookieConnectivity(await api.testConnectivity());
      await refreshStatus();
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '当前配置测试失败');
    } finally {
      setTestingCookie(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 主题设置 */}
      <ThemeSection />

      <DownloadSettingsSection />

      <NetworkSettingsSection />

      <RuntimeSection health={health} />

      <YtDlpUpdateSection />

      <DataBackupSection />

      <DiagnosticsSection />

      <AboutSection />

      {/* Cookie 配置 */}
      <section id="settings-cookie" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
        <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">Cookie 配置</h2>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          配置浏览器 Cookie 后可绕过 YouTube 机器人验证，访问私有/受限内容
        </p>

        {/* 当前状态 */}
        <div className="bg-gray-50 dark:bg-gray-900 rounded-lg p-3 mb-4 flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={cookieStatus} />
            {cookieStatus?.source === 'browser' && (
              <span className="text-sm text-gray-600 dark:text-gray-400">浏览器: {cookieStatus.browser}</span>
            )}
            {cookieStatus?.source === 'file' && (
              <span className="text-sm text-gray-600 dark:text-gray-400">文件: {cookieStatus.fileName}</span>
            )}
            {cookieStatus?.source === 'snapshot' && (
              <span className="text-sm text-gray-600 dark:text-gray-400">来源: Chrome 快照</span>
            )}
            {cookieStatus?.source === 'managed' && (
              <span className="text-sm text-gray-600 dark:text-gray-400">来源: 应用专用 Chrome 登录</span>
            )}
            {cookieStatus?.updatedAt && cookieStatus.source !== 'snapshot' && cookieStatus.source !== 'managed' && (
              <span className="text-xs text-gray-400 dark:text-gray-500">
                更新于 {new Date(cookieStatus.updatedAt).toLocaleString('zh-CN')}
              </span>
            )}
          </div>
          <button
            onClick={refreshStatus}
            className="text-xs text-primary-600 hover:underline"
          >
            刷新
          </button>
        </div>

        {cookieStatus?.migrationRequired && (
          <div className="mb-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm text-amber-800 dark:text-amber-300">
            已停用旧版“每次直读 Chrome”配置，避免 Chrome 打开时反复报错。请完成一次下面的独立授权。
          </div>
        )}

        {/* 推荐：应用管理的独立 YouTube 登录 */}
        <div className="mb-4 rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50/50 dark:bg-primary-950/20 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium text-gray-800 dark:text-gray-100">推荐：专用 Chrome 登录</h3>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                登录阶段使用无调试参数的独立 Chrome；关闭该专用窗口后，应用才会在后台读取 YouTube 登录状态。日常 Chrome 无需关闭。
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!authWindowOpen ? (
                <button
                  type="button"
                  onClick={() => void startYoutubeAuth()}
                  disabled={loading || testingCookie || importingSnapshot || authorizing}
                  className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-40"
                >
                  {authorizing ? '正在打开…' : cookieStatus?.source === 'managed' ? '重新打开专用登录' : '打开专用登录窗口'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void completeYoutubeAuth()}
                    disabled={authorizing}
                    className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700 disabled:opacity-40"
                  >
                    {authorizing ? '正在安全导入…' : '专用窗口已关闭，完成授权'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelYoutubeAuth()}
                    disabled={authorizing}
                    className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm disabled:opacity-40"
                  >
                    取消
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600 dark:text-gray-300">
            <p>当前状态：<span className={cookieValidityClass(cookieStatus)}>{cookieValidityLabel(cookieStatus)}</span></p>
            <p>日常 Chrome：<span className="text-green-600 dark:text-green-400">无需关闭</span></p>
            <p>最近授权：{formatCookieTime(cookieStatus?.importedAt)}</p>
            <p>最近验证：{formatCookieTime(cookieStatus?.lastVerifiedAt)}</p>
          </div>
          {authWindowOpen && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
              请先在专用 Chrome 登录 YouTube，然后关闭整个专用窗口，最后点击“完成授权”。登录时不会启用远程调试。
            </p>
          )}
          {cookieStatus?.source === 'managed' && (
            <p className="mt-2 text-xs text-green-700 dark:text-green-400">
              当前解析与下载使用应用保存的专用登录状态，不会占用或锁定日常 Chrome。
            </p>
          )}
        </div>

        <details className="mb-4 rounded-lg border border-gray-200 dark:border-gray-700 p-3">
          <summary className="cursor-pointer text-sm font-medium text-gray-700 dark:text-gray-300">
            高级兼容方式（可能要求关闭浏览器）
          </summary>
          <div className="mt-4 space-y-4">
            <div>
              <p className="mb-2 text-sm text-gray-700 dark:text-gray-300">旧版 Chrome 快照</p>
              <button
                type="button"
                onClick={() => void importChromeSnapshot()}
                disabled={loading || testingCookie || importingSnapshot || cookieStatus?.browserRunning === true}
                className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm disabled:opacity-40"
              >
                {importingSnapshot ? '正在导入…' : '关闭 Chrome 并导入快照'}
              </button>
            </div>
            <div>
              <p className="mb-2 text-sm text-gray-700 dark:text-gray-300">每次从浏览器直接读取</p>
              <div className="flex flex-wrap gap-2">
                {['chrome', 'edge', 'firefox', 'brave'].map((b) => (
                  <button
                    key={b}
                    onClick={() => handleBrowserConfig(b)}
                    disabled={loading || testingCookie || importingSnapshot || authorizing}
                    className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 disabled:opacity-40 capitalize"
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>
            <FileUpload
              onUploaded={(status) => {
                setCookieStatus(status);
                setCookieConnectivity(null);
              }}
              disabled={loading || testingCookie || importingSnapshot || authorizing}
            />
          </div>
        </details>

        {/* 验证与清除 */}
        {cookieStatus?.configured && (
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void testCookieConfiguration()}
              disabled={loading || testingCookie || importingSnapshot}
              className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-40"
            >
              {testingCookie ? '正在测试…' : '测试当前配置'}
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={loading || testingCookie || importingSnapshot}
              className="px-4 py-2 border border-red-300 text-red-600 dark:text-red-400 rounded-lg text-sm hover:bg-red-50 dark:bg-red-950/40 dark:hover:bg-red-950/40 disabled:opacity-40"
            >
              清除 Cookie 配置
            </button>
          </div>
        )}

        {cookieStatus?.configured && (
          <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
            测试只解析 YouTube 官方测试视频，不会下载媒体，也不会显示 Cookie 内容。
          </p>
        )}

        {cookieConnectivity && (
          <div
            data-testid="cookie-connectivity-result"
            className={`mt-4 rounded-lg border p-4 ${
              cookieConnectivity.ok
                ? 'border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-950/40'
                : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={`text-sm font-medium ${
                cookieConnectivity.ok
                  ? 'text-green-700 dark:text-green-300'
                  : 'text-amber-800 dark:text-amber-300'
              }`}>
                {cookieConnectivity.ok
                  ? '当前配置可连接 YouTube'
                  : `当前配置仍需处理（${cookieConnectivity.code}）`}
              </p>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                耗时 {cookieConnectivity.elapsedMs} ms
              </span>
            </div>
            <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">{cookieConnectivity.message}</p>
            {cookieConnectivity.recommendation && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                下一步：{cookieConnectivity.recommendation}
              </p>
            )}
          </div>
        )}
      </section>

    </div>
  );
}

function AboutSection() {
  const appVersion = useAppVersion();
  const desktopAvailable = Boolean(window.desktop);

  return (
    <section id="settings-about" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">关于应用</h2>
          <p className="text-xs text-gray-400 dark:text-gray-500">
            这里显示的是当前实际运行的程序版本，可用来确认升级是否真正生效。
          </p>
        </div>
        <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
          {desktopAvailable ? '桌面版' : '浏览器版'}
        </span>
      </div>
      <div className="mt-4 rounded-lg bg-gray-50 dark:bg-gray-900 px-4 py-3">
        <p className="text-sm text-gray-700 dark:text-gray-300">
          当前版本：{appVersion ? `v${appVersion}` : desktopAvailable ? '正在读取…' : 'Web 开发环境'}
        </p>
        <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
          桌面版每次启动都会刷新本应用的网页缓存，但不会清除设置、历史记录、Cookie 配置或下载文件。
        </p>
      </div>
    </section>
  );
}

function NetworkSettingsSection() {
  const { notify, openSettings } = useStore();
  const [proxyMode, setProxyMode] = useState<NetworkProxyMode>('auto');
  const [proxyProfiles, setProxyProfiles] = useState<ProxyProfile[]>([]);
  const [selectedProxyProfileId, setSelectedProxyProfileId] = useState('');
  const [savedConfiguration, setSavedConfiguration] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectivityStatus | null>(null);
  const [proxyStatus, setProxyStatus] = useState<NetworkProxyStatus | null>(null);
  const [proxyStatusError, setProxyStatusError] = useState<string | null>(null);
  const [refreshingProxyStatus, setRefreshingProxyStatus] = useState(false);

  const refreshProxyStatus = async (force = false) => {
    setRefreshingProxyStatus(true);
    setProxyStatusError(null);
    try {
      setProxyStatus(await api.getProxyStatus(force));
    } catch (error) {
      setProxyStatus(null);
      setProxyStatusError(error instanceof ApiError ? error.message : '读取当前代理状态失败');
    } finally {
      setRefreshingProxyStatus(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    api.getSettings()
      .then((settings) => {
        if (cancelled) return;
        setProxyMode(settings.proxyMode);
        setProxyProfiles(settings.proxyProfiles);
        setSelectedProxyProfileId(settings.selectedProxyProfileId);
        setSavedConfiguration(JSON.stringify([settings.proxyMode, settings.proxyProfiles, settings.selectedProxyProfileId]));
        setLoaded(true);
      })
      .catch((error) => {
        if (!cancelled) notify(error instanceof ApiError ? error.message : '读取网络设置失败');
      });
    setRefreshingProxyStatus(true);
    api.getProxyStatus()
      .then((status) => {
        if (!cancelled) {
          setProxyStatus(status);
          setProxyStatusError(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setProxyStatus(null);
          setProxyStatusError(error instanceof ApiError ? error.message : '读取当前代理状态失败');
        }
      })
      .finally(() => {
        if (!cancelled) setRefreshingProxyStatus(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  const editableProfiles = proxyProfiles.filter((profile) => profile.id !== 'direct');
  const selectedProfile = editableProfiles.find((profile) => profile.id === selectedProxyProfileId);
  const unsaved = loaded && JSON.stringify([proxyMode, proxyProfiles, selectedProxyProfileId]) !== savedConfiguration;
  const invalidProfiles = editableProfiles.some((profile) => !profile.name.trim() || !profile.url.trim());
  const invalidSelection = proxyMode === 'manual' && !selectedProfile?.url.trim();
  const busy = saving || testing || refreshingProxyStatus;

  const changeMode = (mode: NetworkProxyMode) => {
    setProxyMode(mode);
    if (mode === 'direct') setSelectedProxyProfileId('direct');
    if (mode === 'manual' && !selectedProfile) {
      setSelectedProxyProfileId(editableProfiles[0]?.id ?? '');
    }
  };

  const updateProfile = (id: string, values: Partial<Pick<ProxyProfile, 'name' | 'url'>>) => {
    setProxyProfiles((profiles) => profiles.map((profile) => profile.id === id ? { ...profile, ...values } : profile));
  };

  const addProfile = () => {
    const profile = { id: crypto.randomUUID(), name: `代理 ${editableProfiles.length + 1}`, url: '' };
    setProxyProfiles([...editableProfiles, profile, { id: 'direct', name: '直连', url: '' }]);
    if (proxyMode === 'manual' && !selectedProfile) setSelectedProxyProfileId(profile.id);
  };

  const removeProfile = (id: string) => {
    const remaining = proxyProfiles.filter((profile) => profile.id !== id);
    setProxyProfiles(remaining);
    if (selectedProxyProfileId === id) {
      setSelectedProxyProfileId(remaining.find((profile) => profile.id !== 'direct')?.id ?? 'direct');
    }
  };

  const moveProfile = (index: number, direction: -1 | 1) => {
    const reordered = [...editableProfiles];
    const current = reordered[index];
    const neighbor = reordered[index + direction];
    if (!current || !neighbor) return;
    reordered[index] = neighbor;
    reordered[index + direction] = current;
    setProxyProfiles([...reordered, { id: 'direct', name: '直连', url: '' }]);
  };

  const save = async () => {
    if (invalidProfiles || invalidSelection) {
      notify('请为每个代理档位填写名称和地址，并为手动模式选择一个代理档位');
      return;
    }
    setSaving(true);
    try {
      const settings = await api.updateSettings({
        proxyMode,
        proxyProfiles: proxyProfiles.map((profile) => ({ ...profile, name: profile.name.trim(), url: profile.url.trim() })),
        selectedProxyProfileId,
      });
      setProxyMode(settings.proxyMode);
      setProxyProfiles(settings.proxyProfiles);
      setSelectedProxyProfileId(settings.selectedProxyProfileId);
      setSavedConfiguration(JSON.stringify([settings.proxyMode, settings.proxyProfiles, settings.selectedProxyProfileId]));
      setResult(null);
      await refreshProxyStatus();
      notify(`网络设置已保存：${proxyModeLabel(settings.proxyMode)}，将用于后续请求`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '代理设置保存失败');
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.testConnectivity());
      await refreshProxyStatus();
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '连接测试失败');
    } finally {
      setTesting(false);
    }
  };

  const resultProxyMode = result?.proxyMode ?? (result?.proxyConfigured ? 'manual' : 'direct');
  const resultProxySource = result?.proxySource ?? resultProxyMode;
  const resultEffectiveProxyUrl = result?.effectiveProxyUrl
    ?? (result?.proxyConfigured ? selectedProfile?.url ?? '' : '');
  const resultProxyLabel = result?.proxyMessage
    ? result.proxyMessage
    : resultEffectiveProxyUrl
      ? resultEffectiveProxyUrl
      : '直连';

  return (
    <section id="settings-network" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">网络与连接测试</h2>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
        保存常用代理档位，自动选择当前能访问 YouTube 的代理。设置用于新请求，正在运行的下载不会迁移连接。
      </p>

      <div className="mb-4">
        <p className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">代理模式</p>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="代理模式">
          {([
            ['auto', '自动探测', '按档位顺序选择可用代理'],
            ['manual', '手动指定', '固定使用所选档位，不预探测'],
            ['direct', '直连', '使用内置直连档位'],
          ] as const).map(([value, label, description]) => (
            <label
              key={value}
              className={`cursor-pointer rounded-lg border px-3 py-2 ${
                proxyMode === value
                  ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/30'
                  : 'border-gray-200 dark:border-gray-700'
              }`}
            >
              <span className="flex items-start gap-2">
                <input
                  type="radio"
                  name="proxy-mode"
                  value={value}
                  checked={proxyMode === value}
                  onChange={() => changeMode(value)}
                  disabled={!loaded || busy}
                  className="mt-0.5"
                />
                <span>
                  <span className="block text-sm text-gray-700 dark:text-gray-200">{label}</span>
                  <span className="block mt-0.5 text-xs text-gray-400 dark:text-gray-500">{description}</span>
                </span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="mb-4 space-y-2" data-testid="proxy-profiles">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300">代理档位（从上到下依次尝试）</p>
          <button type="button" onClick={addProfile} disabled={!loaded || busy}
            className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-xs disabled:opacity-40">
            新增档位
          </button>
        </div>
        {editableProfiles.map((profile, index) => (
          <div key={profile.id} className="rounded-lg border border-gray-200 dark:border-gray-700 p-3">
            <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <label className="text-xs text-gray-500 dark:text-gray-400">
                档位 {index + 1} 名称
                <input aria-label={`档位 ${index + 1} 名称`} value={profile.name} disabled={busy}
                  onChange={(event) => updateProfile(profile.id, { name: event.target.value })}
                  placeholder="例如：Clash"
                  className="mt-1 w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 rounded-lg text-sm text-gray-800 dark:text-gray-100" />
              </label>
              <label className="text-xs text-gray-500 dark:text-gray-400">
                代理地址
                <input aria-label={`档位 ${index + 1} 代理地址`} value={profile.url} disabled={busy}
                  onChange={(event) => updateProfile(profile.id, { url: event.target.value })}
                  placeholder="例如：http://127.0.0.1:7890" spellCheck={false}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 rounded-lg text-sm font-mono text-gray-800 dark:text-gray-100" />
              </label>
            </div>
            <div className="mt-2 flex justify-end gap-3 text-xs">
              <button type="button" aria-label={`上移档位 ${index + 1}`} onClick={() => moveProfile(index, -1)} disabled={busy || index === 0} className="disabled:opacity-40">上移</button>
              <button type="button" aria-label={`下移档位 ${index + 1}`} onClick={() => moveProfile(index, 1)} disabled={busy || index === editableProfiles.length - 1} className="disabled:opacity-40">下移</button>
              <button type="button" aria-label={`删除档位 ${index + 1}`} onClick={() => removeProfile(profile.id)} disabled={busy} className="text-red-600 dark:text-red-400 disabled:opacity-40">删除</button>
            </div>
          </div>
        ))}
        {loaded && editableProfiles.length === 0 && <p className="text-xs text-amber-700 dark:text-amber-300">尚未配置代理档位。自动模式会明确报错，请新增代理或选择直连。</p>}
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2 text-xs text-gray-500 dark:text-gray-400">
          内置档位：直连 · 无代理地址 · 选择上方「直连」使用，不参与自动代理候选，不能编辑或删除。
        </div>
      </div>

      {proxyMode === 'manual' && (
        <label className="mb-4 block text-sm text-gray-700 dark:text-gray-300">
          手动使用的档位
          <select aria-label="手动使用的档位" value={selectedProfile?.id ?? ''} disabled={!loaded || busy}
            onChange={(event) => setSelectedProxyProfileId(event.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 rounded-lg text-sm">
            <option value="" disabled>请选择代理档位</option>
            {editableProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name || '未命名'} · {profile.url || '未填写地址'}</option>)}
          </select>
        </label>
      )}
      <p className="mb-3 text-xs text-gray-400 dark:text-gray-500">
        支持 http、https、socks5、socks5h，不接受包含账号或密码的地址。自动模式的探测结果缓存 60 秒；所有代理不可用时会明确报错，不会自动改为直连。
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!loaded || busy || invalidProfiles || invalidSelection}
          className="px-4 py-2 border border-primary-300 text-primary-700 dark:text-primary-300 rounded-lg text-sm hover:bg-primary-50 dark:hover:bg-primary-950/40 disabled:opacity-40"
        >
          {saving ? '保存中…' : '保存网络设置'}
        </button>
        <button
          type="button"
          onClick={() => void testConnection()}
          disabled={!loaded || busy || unsaved}
          className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-40"
        >
          {testing ? '测试中…' : '测试 YouTube 连接'}
        </button>
      </div>
      {unsaved && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">有未保存的修改。先保存，再探测或测试连接；下方状态对应已保存的配置。</p>}
      {(invalidProfiles || invalidSelection) && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">代理档位的名称和地址不能为空；手动模式还需要选择代理档位。</p>
      )}

      <div data-testid="network-proxy-status" className="mt-4 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-gray-700 dark:text-gray-200">当前有效代理状态</p>
          <button
            type="button"
            onClick={() => void refreshProxyStatus(true)}
            disabled={!loaded || busy || unsaved}
            className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-xs text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-800 disabled:opacity-40"
          >
            {refreshingProxyStatus ? '读取中…' : proxyMode === 'manual' ? '刷新指定档位' : '立即重新探测'}
          </button>
        </div>
        {proxyStatus && (
          <>
            <p className={`mt-2 text-sm break-all ${proxyStatus.available ? 'text-gray-700 dark:text-gray-200' : 'text-amber-700 dark:text-amber-300'}`}>
              {proxyStatus.available
                ? `${proxyStatus.profileName ?? (proxyStatus.mode === 'direct' ? '直连' : '当前档位')} · ${proxyStatus.url || '不使用代理'}`
                : proxyStatus.message ?? '当前代理不可用'}
            </p>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              模式：{proxyModeLabel(proxyStatus.mode)} · 最近探测：{proxyStatus.testedAt ? new Date(proxyStatus.testedAt).toLocaleString() : '尚未探测'}
              {proxyStatus.cached ? ' · 缓存结果（最长 60 秒）' : ''}
            </p>
            {proxyStatus.mode === 'manual' && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">手动模式不进行预探测。当前显示指定档位，是否可访问以实际请求或「测试 YouTube 连接」为准。</p>}
            {proxyStatus.available && proxyStatus.message && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{proxyStatus.message}</p>}
            {proxyStatus.checks && proxyStatus.checks.length > 0 && (
              <ul className="mt-3 space-y-2 text-xs text-gray-600 dark:text-gray-300" aria-label="最近代理探测明细">
                {proxyStatus.checks.map((check) => (
                  <li key={check.profileId} className="border-t border-gray-200 dark:border-gray-700 pt-2 break-all">
                    <p>{check.profileName} · {check.url || '直连'}</p>
                    <p>端口连接：{proxyCheckLabel(check.tcp)} · YouTube 出口：{proxyCheckLabel(check.exit)}</p>
                    {check.reason && <p className="mt-1 text-amber-700 dark:text-amber-300">{check.reason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {!proxyStatus && proxyStatusError && (
          <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{proxyStatusError}</p>
        )}
        {!proxyStatus && !proxyStatusError && (
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">正在读取当前代理状态…</p>
        )}
      </div>

      {result && (
        <div className={`mt-4 rounded-lg border p-4 ${
          result.ok
            ? 'border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-950/40'
            : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40'
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`text-sm font-medium ${result.ok ? 'text-green-700 dark:text-green-300' : 'text-amber-800 dark:text-amber-300'}`}>
              {result.ok ? '连接正常' : `连接需要处理（${result.code}）`}
            </p>
            <span className="text-xs text-gray-500 dark:text-gray-400">耗时 {result.elapsedMs} ms</span>
          </div>
          <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">{result.message}</p>
          {result.videoTitle && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">测试视频：{result.videoTitle}</p>}
          {result.recommendation && <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">建议：{result.recommendation}</p>}
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            实际模式：{proxyModeLabel(resultProxyMode)} · 来源：{proxyModeLabel(resultProxySource)} · Cookie：{result.cookieConfigured ? '已配置' : '未配置'}
          </p>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">有效代理：{resultProxyLabel}</p>
          {(result.code === 'RATE_LIMITED' || result.code === 'COOKIE_ERROR') && (
            <button
              type="button"
              onClick={() => openSettings('cookie')}
              className="mt-3 px-3 py-1.5 text-xs rounded-md bg-amber-600 text-white hover:bg-amber-700"
            >
              {result.code === 'COOKIE_ERROR' ? '修复 Cookie' : '去配置 Cookie'}
            </button>
          )}
          {(result.code === 'YT_DLP_MISSING' || result.code === 'YT_DLP_OUTDATED') && (
            <button
              type="button"
              onClick={() => openSettings(result.code === 'YT_DLP_OUTDATED' ? 'update' : 'runtime')}
              className="mt-3 px-3 py-1.5 text-xs rounded-md bg-amber-600 text-white hover:bg-amber-700"
            >
              {result.code === 'YT_DLP_OUTDATED' ? '去更新 yt-dlp' : '检查运行环境'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function proxyModeLabel(mode: NetworkProxyMode | undefined): string {
  switch (mode) {
    case 'auto': return '自动探测';
    case 'manual': return '手动指定';
    case 'direct': return '直连';
    default: return '未知';
  }
}

function proxyCheckLabel(status: 'passed' | 'failed' | 'skipped'): string {
  return status === 'passed' ? '通过' : status === 'failed' ? '失败' : '未执行';
}

function DownloadSettingsSection() {
  const { notify } = useStore();
  const [settings, setSettings] = useState<AppSettingsStatus | null>(null);
  const [downloadPath, setDownloadPath] = useState('');
  const [maxConcurrent, setMaxConcurrent] = useState(2);
  const [maxRetries, setMaxRetries] = useState(2);
  const [namingTemplate, setNamingTemplate] = useState('{course}/{date}_{num}_{title}.{ext}');
  const [gentleMode, setGentleMode] = useState(true);
  const [gentleRateLimitMbps, setGentleRateLimitMbps] = useState(2);
  const [gentleCooldownSeconds, setGentleCooldownSeconds] = useState(30);
  const [gentleBatchLimit, setGentleBatchLimit] = useState(20);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getSettings()
      .then((value) => {
        if (cancelled) return;
        setSettings(value);
        setDownloadPath(value.downloadPath);
        setMaxConcurrent(value.maxConcurrent);
        setMaxRetries(value.maxRetries);
        setNamingTemplate(value.namingTemplate);
        setGentleMode(value.gentleMode);
        setGentleRateLimitMbps(value.gentleRateLimitMbps);
        setGentleCooldownSeconds(value.gentleCooldownSeconds);
        setGentleBatchLimit(value.gentleBatchLimit);
      })
      .catch((error) => {
        if (!cancelled) notify(error instanceof ApiError ? error.message : '读取下载设置失败');
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  const chooseDirectory = async () => {
    const selected = await window.desktop?.selectDirectory();
    if (selected) setDownloadPath(selected);
  };

  const save = async () => {
    setSaving(true);
    try {
      const value = await api.updateSettings({
        downloadPath: downloadPath.trim(),
        maxConcurrent,
        maxRetries,
        namingTemplate: namingTemplate.trim(),
        gentleMode,
        gentleRateLimitMbps,
        gentleCooldownSeconds,
        gentleBatchLimit,
      });
      setSettings(value);
      setDownloadPath(value.downloadPath);
      setMaxConcurrent(value.maxConcurrent);
      setMaxRetries(value.maxRetries);
      setNamingTemplate(value.namingTemplate);
      setGentleMode(value.gentleMode);
      setGentleRateLimitMbps(value.gentleRateLimitMbps);
      setGentleCooldownSeconds(value.gentleCooldownSeconds);
      setGentleBatchLimit(value.gentleBatchLimit);
      notify(value.persistent ? '下载设置已保存' : '设置已应用，但数据库不可用，重启后会恢复默认值');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '下载设置保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section id="settings-download" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">下载设置</h2>
          <p className="text-xs text-gray-400 dark:text-gray-500">
            保存后立即用于新加入的任务，正在下载的任务不会被中断。
          </p>
        </div>
        {settings && (
          <span className={`text-xs px-2 py-0.5 rounded-full ${
            settings.persistent
              ? 'bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-400'
              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
          }`}>
            {settings.persistent ? '已持久化' : '仅本次运行'}
          </span>
        )}
      </div>

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
            下载目录
          </label>
          <div className="flex gap-2">
            <input
              value={downloadPath}
              onChange={(event) => setDownloadPath(event.target.value)}
              placeholder="例如：D:\\学习资料"
              className="min-w-0 flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            {window.desktop && (
              <button
                type="button"
                onClick={chooseDirectory}
                className="shrink-0 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-700"
              >
                浏览…
              </button>
            )}
          </div>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">目录不存在时会自动创建。</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
              同时下载数量
            </label>
            <select
              value={maxConcurrent}
              onChange={(event) => setMaxConcurrent(Number(event.target.value))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
              网络失败自动重试
            </label>
            <select
              value={maxRetries}
              onChange={(event) => setMaxRetries(Number(event.target.value))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {[0, 1, 2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>{value === 0 ? '不自动重试' : `${value} 次`}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
              文件命名规则
            </label>
            <input
              value={namingTemplate}
              onChange={(event) => setNamingTemplate(event.target.value)}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
              可用变量：{'{course}'} {'{date}'} {'{num}'} {'{title}'} {'{quality}'} {'{ext}'}；必须包含 {'{title}'} 和 {'{ext}'}。
            </p>
        </div>

        <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={gentleMode}
              onChange={(event) => setGentleMode(event.target.checked)}
              className="accent-primary-600"
            />
            开启温和下载模式
          </label>
          <p className="text-xs text-amber-700 dark:text-amber-300">
            会限制下载速度、串行分片并在任务间等待；不保证不被 YouTube 限流。开启时有效并发固定为 1，但会保留你设置的同时下载数量。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-gray-600 dark:text-gray-400 mb-1">单任务限速（MB/s）</label>
              <input type="number" min={1} max={10} step={1} value={gentleRateLimitMbps} onChange={(event) => setGentleRateLimitMbps(Number(event.target.value))} className="input" />
            </div>
            <div>
              <label className="block text-xs text-gray-600 dark:text-gray-400 mb-1">任务间冷却（秒）</label>
              <input type="number" min={10} max={300} step={1} value={gentleCooldownSeconds} onChange={(event) => setGentleCooldownSeconds(Number(event.target.value))} className="input" />
            </div>
            <div>
              <label className="block text-xs text-gray-600 dark:text-gray-400 mb-1">单次批量上限</label>
              <input type="number" min={1} max={50} step={1} value={gentleBatchLimit} onChange={(event) => setGentleBatchLimit(Number(event.target.value))} className="input" />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            onClick={save}
            disabled={saving || !settings || !downloadPath.trim() || !namingTemplate.trim()}
            className="px-5 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-40"
          >
            {saving ? '保存中…' : '保存下载设置'}
          </button>
        </div>
      </div>
    </section>
  );
}

function DiagnosticsSection() {
  const { notify } = useStore();
  const [opening, setOpening] = useState(false);
  const [generating, setGenerating] = useState(false);
  const desktopAvailable = Boolean(window.desktop);

  const saveReport = async () => {
    if (!window.desktop) return;
    setGenerating(true);
    try {
      const result = await window.desktop.saveDiagnosticReport();
      if (result.saved) notify(`诊断报告已保存：${result.path ?? '所选位置'}`);
    } catch {
      notify('诊断报告生成失败，请改用“打开日志目录”');
    } finally {
      setGenerating(false);
    }
  };

  const openLogs = async () => {
    if (!window.desktop) return;
    setOpening(true);
    try {
      const result = await window.desktop.openLogsDirectory();
      notify(result.error ? `无法打开日志目录：${result.error}` : `已打开日志目录：${result.path}`);
    } catch {
      notify('无法打开日志目录');
    } finally {
      setOpening(false);
    }
  };

  return (
    <section id="settings-diagnostics" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">诊断与日志</h2>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
        下载失败时可生成脱敏诊断报告，再提供给开发者定位问题。报告只保存到你主动选择的位置，不会自动上传。
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void saveReport()}
          disabled={!desktopAvailable || opening || generating}
          className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-40"
        >
          {generating ? '正在生成…' : desktopAvailable ? '生成脱敏诊断报告…' : '仅桌面版可用'}
        </button>
        <button
          type="button"
          onClick={openLogs}
          disabled={!desktopAvailable || opening || generating}
          className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-40"
        >
          {opening ? '正在打开…' : '打开原始日志目录'}
        </button>
      </div>
      <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
        报告默认遮蔽 Cookie、认证信息、代理凭据、URL 查询参数和本机完整路径；发送前仍建议自行浏览确认。
      </p>
    </section>
  );
}

function DataBackupSection() {
  const { notify } = useStore();
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const desktopAvailable = Boolean(window.desktop);

  const saveBackup = async () => {
    if (!window.desktop) return;
    setSaving(true);
    try {
      const result = await window.desktop.saveDataBackup();
      if (result.saved) {
        notify(`已备份 ${result.taskCount ?? 0} 条任务记录：${result.path ?? '所选位置'}`);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : '数据备份失败');
    } finally {
      setSaving(false);
    }
  };

  const restoreBackup = async () => {
    if (!window.desktop) return;
    setRestoring(true);
    try {
      const result = await window.desktop.restoreDataBackup();
      if (!result.restored) setRestoring(false);
    } catch (error) {
      notify(error instanceof Error ? error.message : '数据恢复失败，当前数据未改变');
      setRestoring(false);
    }
  };

  return (
    <section id="settings-backup" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">本地数据备份</h2>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
        备份任务、历史和普通设置，便于重装或误删后恢复。所有操作都只读写你主动选择的本地文件。
      </p>
      <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
        <p>备份会包含视频标题、下载路径和代理地址，但不包含 Cookie 内容，也不复制已经下载的媒体文件。</p>
        <p className="mt-1">恢复会替换当前任务、历史和普通设置；确认后应用自动重启，原运行任务会安全转为暂停。</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void saveBackup()}
          disabled={!desktopAvailable || saving || restoring}
          className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-40"
        >
          {saving ? '正在生成备份…' : desktopAvailable ? '导出数据备份…' : '仅桌面版可用'}
        </button>
        <button
          type="button"
          onClick={() => void restoreBackup()}
          disabled={!desktopAvailable || saving || restoring}
          className="px-4 py-2 border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 rounded-lg text-sm hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-40"
        >
          {restoring ? '正在检查备份…' : '从备份恢复…'}
        </button>
      </div>
    </section>
  );
}

function YtDlpUpdateSection() {
  const { notify } = useStore();
  const [status, setStatus] = useState<YtDlpUpdateStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getYtDlpUpdateStatus()
      .then((value) => {
        if (!cancelled) setStatus(value);
      })
      .catch((error) => {
        if (!cancelled) notify(error instanceof ApiError ? error.message : '读取 yt-dlp 更新状态失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  const update = async () => {
    setUpdating(true);
    try {
      const value = await api.updateYtDlp();
      setStatus(value);
      setConfirming(false);
      notify(value.restartRequired
        ? `yt-dlp ${value.installedVersion ?? ''} 已安装，重启应用后生效`
        : `yt-dlp 已更新到 ${value.currentVersion ?? value.installedVersion ?? '最新版本'}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'yt-dlp 更新失败');
    } finally {
      setUpdating(false);
    }
  };

  const restart = async () => {
    if (!window.desktop) {
      notify('请关闭并重新打开桌面应用');
      return;
    }
    await window.desktop.restartApp();
  };

  const sourceLabel = status?.source === 'updated'
    ? '用户更新版'
    : status?.source === 'bundled'
      ? '应用内置版'
      : status?.source === 'custom'
        ? '自定义文件'
        : '系统 PATH';

  return (
    <section id="settings-update" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">yt-dlp 更新</h2>
          <p className="text-xs text-gray-400 dark:text-gray-500">
            YouTube 规则变化时，更新下载核心通常能恢复解析和下载。
          </p>
        </div>
        <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
          {loading ? '读取中' : sourceLabel}
        </span>
      </div>

      <div className="mt-4 rounded-lg bg-gray-50 dark:bg-gray-900 px-4 py-3 text-sm text-gray-700 dark:text-gray-300">
        <p>当前运行：{status?.currentVersion ?? '未知'}</p>
        {status?.installedVersion && status.installedVersion !== status.currentVersion && (
          <p className="mt-1 text-green-600 dark:text-green-400">已安装：{status.installedVersion}</p>
        )}
        <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
          更新通道：官方 Nightly（yt-dlp 推荐普通用户使用）
        </p>
        {status?.message && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{status.message}</p>}
      </div>

      {confirming && (
        <div className="mt-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm text-amber-800 dark:text-amber-300">
          <p>将连接 yt-dlp 官方发布源，把更新文件写入本机应用数据目录。不会修改安装目录。</p>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)} className="px-3 py-1.5 text-xs">取消</button>
            <button type="button" onClick={() => void update()} disabled={updating} className="px-3 py-1.5 text-xs rounded-md bg-amber-600 text-white disabled:opacity-40">
              {updating ? '正在更新…' : '确认更新'}
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 flex justify-end gap-2">
        {status?.restartRequired && (
          <button type="button" onClick={() => void restart()} className="px-4 py-2 text-sm border border-green-300 text-green-700 dark:text-green-400 rounded-lg hover:bg-green-50 dark:hover:bg-green-950/40">
            {window.desktop ? '立即重启并启用' : '请重启桌面应用'}
          </button>
        )}
        {!status?.restartRequired && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={loading || !status?.updateSupported || updating || confirming}
            className="px-4 py-2 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-40"
          >
            更新到官方 Nightly
          </button>
        )}
      </div>
    </section>
  );
}

function RuntimeSection({ health }: { health: HealthStatus | null }) {
  const tools = [
    { name: 'yt-dlp', status: health?.runtime.ytDlp },
    { name: 'Deno', status: health?.runtime.deno },
    { name: 'YouTube EJS', status: health?.runtime.ejs },
    { name: 'PO Token Provider', status: health?.runtime.poTokenProvider },
    { name: 'ffmpeg', status: health?.runtime.ffmpeg },
  ];

  return (
    <section id="settings-runtime" className="scroll-mt-20 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">运行环境</h2>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
        下载器启动时会自动检查必要工具。
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        {tools.map(({ name, status }) => (
          <div
            key={name}
            className="rounded-lg border border-gray-200 dark:border-gray-700 px-4 py-3"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-gray-800 dark:text-gray-100">{name}</span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${
                  status?.available
                    ? 'bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-400'
                    : 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400'
                }`}
              >
                {status?.available ? '可用' : health ? '不可用' : '检查中'}
              </span>
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-2 break-all">
              {(status?.available ? status.version ?? status.message : status?.message ?? status?.version) ?? '正在读取状态…'}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 主题设置区域 */
function ThemeSection() {
  const { mode, setThemeMode } = useTheme();

  const options: { value: ThemeMode; label: string; icon: string; desc: string }[] = [
    { value: 'light', label: '亮色', icon: '☀️', desc: '始终使用亮色主题' },
    { value: 'dark', label: '暗色', icon: '🌙', desc: '始终使用暗色主题' },
    { value: 'system', label: '跟随系统', icon: '🖥️', desc: '根据系统设置自动切换' },
  ];

  return (
    <section className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
      <h2 className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">主题外观</h2>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
        选择应用的主题外观，设置会自动保存
      </p>
      <div className="grid grid-cols-3 gap-3">
        {options.map((opt) => (
          <button
            key={opt.value}
            onClick={() => setThemeMode(opt.value)}
            className={`p-4 rounded-lg border text-center transition-colors ${
              mode === opt.value
                ? 'border-primary-500 bg-primary-50 dark:bg-primary-600/20'
                : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
            }`}
          >
            <div className="text-2xl mb-1">{opt.icon}</div>
            <div className="text-sm font-medium text-gray-800 dark:text-gray-100">{opt.label}</div>
            <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{opt.desc}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Cookie 文件上传组件 */
function FileUpload({
  onUploaded,
  disabled,
}: {
  onUploaded: (status: CookieStatus) => void;
  disabled: boolean;
}) {
  const { notify } = useStore();
  const [content, setContent] = useState('');
  const [uploading, setUploading] = useState(false);

  const handleUpload = async () => {
    if (!content.trim()) {
      notify('请粘贴 Cookie 文件内容');
      return;
    }
    setUploading(true);
    try {
      const status = await api.setCookieFile(content);
      onUploaded(status);
      notify('Cookie 文件已上传');
      setContent('');
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : '上传失败';
      notify(msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        方式二：粘贴 Netscape Cookie 文件内容
      </label>
      <p className="text-xs text-amber-600 dark:text-amber-400 mb-2">
        内容只保存在本机应用数据目录，并限制为当前系统账号读取；共享电脑建议优先使用浏览器方式，用完后及时清除配置。
      </p>
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="# Netscape HTTP Cookie File&#10;.youtube.com	TRUE	/	TRUE	9999999999	SID	..."
        rows={4}
        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary-500 resize-none"
      />
      <div className="flex items-center justify-between mt-2">
        <p className="text-xs text-gray-400 dark:text-gray-500">
          使用浏览器扩展 "Get cookies.txt LOCALLY" 导出
        </p>
        <button
          onClick={handleUpload}
          disabled={disabled || uploading || !content.trim()}
          className="px-4 py-1.5 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-40"
        >
          {uploading ? '上传中...' : '上传'}
        </button>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: CookieStatus | null }) {
  if (!status || !status.configured) {
    return (
      <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">
        未配置
      </span>
    );
  }
  if (status.source === 'snapshot' || status.source === 'managed') {
    return (
      <span className={`text-xs px-2 py-0.5 rounded-full ${
        status.validity === 'valid'
          ? 'bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-400'
          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400'
      }`}>
        {status.source === 'managed' ? '专用登录' : 'Chrome 快照'}
      </span>
    );
  }
  return (
    <span className="text-xs px-2 py-0.5 rounded-full bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-400">
      已配置
    </span>
  );
}

function cookieValidityLabel(status: CookieStatus | null): string {
  if (!status || (status.source !== 'snapshot' && status.source !== 'managed')) return '尚未授权';
  switch (status.validity) {
    case 'valid': return '有效';
    case 'possibly_expired': return '可能失效，建议刷新或重新验证';
    case 'verification_failed': return '验证失败，请刷新';
    default: return '尚未导入';
  }
}

function cookieValidityClass(status: CookieStatus | null): string {
  const managedSource = status?.source === 'snapshot' || status?.source === 'managed';
  return managedSource && status?.validity === 'valid'
    ? 'text-green-600 dark:text-green-400'
    : managedSource
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-gray-500 dark:text-gray-400';
}

function formatCookieTime(value: string | undefined): string {
  return value ? new Date(value).toLocaleString('zh-CN') : '尚无记录';
}
