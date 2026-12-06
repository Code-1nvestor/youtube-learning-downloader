import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initDatabase, type DbContext } from '../server/db/database.ts';
import { SettingsService } from '../server/services/settings.service.ts';
import { loadConfig } from '../server/config.ts';
import { AppError } from '../server/types/errors.ts';

function assertAppError(code: AppError['code']): (error: unknown) => boolean {
  return (error) => error instanceof AppError && error.code === code;
}

test('persists application settings and reloads them after restart', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-'));
  const dbPath = path.join(root, 'data', 'app.db');
  const defaultDownloadPath = path.join(root, 'default-downloads');
  const customDownloadPath = path.join(root, 'course-downloads');
  let db: DbContext | null = null;

  try {
    db = initDatabase(dbPath);
    const service = new SettingsService(
      {
        downloadPath: defaultDownloadPath,
        maxConcurrent: 2,
        maxRetries: 2,
        namingTemplate: '{course}/{date}_{num}_{title}.{ext}',
        proxyUrl: '',
      },
      db,
    );

    const updated = service.update({
      downloadPath: customDownloadPath,
      maxConcurrent: 4,
      maxRetries: 3,
      namingTemplate: '{course}/{num}_{title}.{ext}',
      proxyUrl: 'http://127.0.0.1:7890',
      gentleMode: false,
      gentleRateLimitMbps: 4,
      gentleCooldownSeconds: 60,
      gentleBatchLimit: 10,
    });
    assert.equal(updated.persistent, true);
    assert.equal(updated.maxConcurrent, 4);
    assert.equal(updated.proxyMode, 'manual');
    assert.equal(updated.maxRetries, 3);
    assert.equal(updated.downloadPath, path.resolve(customDownloadPath));
    assert.equal(fs.existsSync(customDownloadPath), true);
    assert.equal(updated.gentleMode, false);
    assert.equal(updated.gentleRateLimitMbps, 4);
    assert.equal(updated.gentleCooldownSeconds, 60);
    assert.equal(updated.gentleBatchLimit, 10);

    db.close();
    db = initDatabase(dbPath);
    const restored = new SettingsService(
      {
        downloadPath: defaultDownloadPath,
        maxConcurrent: 1,
        maxRetries: 1,
        namingTemplate: '{title}.{ext}',
        proxyUrl: '',
      },
      db,
    ).getStatus();

    assert.equal(restored.downloadPath, path.resolve(customDownloadPath));
    assert.equal(restored.maxConcurrent, 4);
    assert.equal(restored.maxRetries, 3);
    assert.equal(restored.namingTemplate, '{course}/{num}_{title}.{ext}');
    assert.equal(restored.proxyUrl, 'http://127.0.0.1:7890');
    assert.equal(restored.proxyMode, 'manual');
    assert.equal(restored.gentleMode, false);
    assert.equal(restored.gentleRateLimitMbps, 4);
    assert.equal(restored.gentleCooldownSeconds, 60);
    assert.equal(restored.gentleBatchLimit, 10);
  } finally {
    db?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('preserves the saved manual address across proxy modes and restarts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-modes-'));
  const db = initDatabase(path.join(root, 'app.db'));
  const defaults = {
    downloadPath: path.join(root, 'downloads'),
    maxConcurrent: 2,
    maxRetries: 2,
    namingTemplate: '{title}.{ext}',
    proxyMode: 'auto' as const,
    proxyUrl: '',
  };
  try {
    const service = new SettingsService(defaults, db);
    assert.equal(service.getStatus().proxyMode, 'auto');
    service.update({ proxyMode: 'manual', proxyUrl: 'http://127.0.0.1:10808' });
    assert.equal(service.update({ proxyMode: 'auto' }).proxyUrl, 'http://127.0.0.1:10808');
    assert.equal(new SettingsService(defaults, db).getStatus().proxyMode, 'auto');
    assert.equal(service.update({ proxyMode: 'direct' }).proxyUrl, 'http://127.0.0.1:10808');
    assert.equal(new SettingsService(defaults, db).getStatus().proxyMode, 'direct');
    assert.equal(service.update({ proxyMode: 'manual' }).proxyUrl, 'http://127.0.0.1:10808');
    assert.equal(new SettingsService(defaults, db).getStatus().proxyMode, 'manual');
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('migrates the legacy address once into a default profile and auto mode', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-legacy-mode-'));
  const db = initDatabase(path.join(root, 'app.db'));
  const defaults = {
    downloadPath: path.join(root, 'downloads'),
    maxConcurrent: 2,
    maxRetries: 2,
    namingTemplate: '{title}.{ext}',
    proxyMode: 'auto' as const,
    proxyUrl: '',
  };
  try {
    const updatedAt = new Date().toISOString();
    db.stmts.upsertSetting.run('maxConcurrent', '4', updatedAt);
    db.stmts.upsertSetting.run('proxyUrl', JSON.stringify('http://127.0.0.1:7890'), updatedAt);
    const status = new SettingsService(defaults, db).getStatus();
    assert.equal(status.proxyMode, 'auto');
    assert.equal(status.proxyUrl, 'http://127.0.0.1:7890');
    assert.equal(status.maxConcurrent, 4);
    assert.equal(status.selectedProxyProfileId, 'default');
    assert.deepEqual(status.proxyProfiles.map(profile => [profile.name, profile.url]), [
      ['默认', 'http://127.0.0.1:7890'], ['v2rayN', 'http://127.0.0.1:10808'], ['直连', ''],
    ]);
    const saved = db.db.prepare("SELECT value FROM app_settings WHERE key = 'proxyProfiles'").get() as { value: string };
    assert.deepEqual(JSON.parse(saved.value), status.proxyProfiles);
    const { persistent: _persistent, ...expectedSettings } = status;
    assert.deepEqual(new SettingsService(defaults, db).getSettings(), expectedSettings);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('loads persisted proxy mode and address independently of database row order', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-mode-order-'));
  const db = initDatabase(path.join(root, 'app.db'));
  const defaults = {
    downloadPath: path.join(root, 'downloads'),
    maxConcurrent: 2,
    maxRetries: 2,
    namingTemplate: '{title}.{ext}',
    proxyMode: 'auto' as const,
    proxyUrl: '',
  };
  try {
    const updatedAt = new Date().toISOString();
    db.stmts.upsertSetting.run('proxyMode', JSON.stringify('manual'), updatedAt);
    db.stmts.upsertSetting.run('proxyUrl', JSON.stringify('http://127.0.0.1:10808'), updatedAt);
    assert.equal(new SettingsService(defaults, db).getStatus().proxyMode, 'auto');
    db.stmts.upsertSetting.run('proxyMode', JSON.stringify('system'), updatedAt);
    const following = new SettingsService(defaults, db).getStatus();
    assert.equal(following.proxyMode, 'auto');
    assert.equal(following.proxyUrl, 'http://127.0.0.1:10808');
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('keeps legacy address-only updates compatible and gives explicit modes priority', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-mode-update-'));
  try {
    const service = new SettingsService({
      downloadPath: path.join(root, 'downloads'),
      maxConcurrent: 2,
      maxRetries: 2,
      namingTemplate: '{title}.{ext}',
      proxyMode: 'auto',
      proxyUrl: '',
    });
    assert.equal(service.update({ proxyUrl: 'http://127.0.0.1:10808' }).proxyMode, 'manual');
    assert.equal(service.update({ proxyUrl: ' ' }).proxyMode, 'direct');
    assert.equal(service.update({ proxyMode: 'auto', proxyUrl: 'http://127.0.0.1:7890' }).proxyMode, 'auto');
    assert.equal(service.update({ proxyMode: 'direct', proxyUrl: 'http://127.0.0.1:10808' }).proxyMode, 'direct');
    assert.equal(service.update({ maxConcurrent: 3 }).proxyMode, 'direct');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects unknown proxy modes and normalizes selecting the built-in direct profile', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-mode-validation-'));
  try {
    const service = new SettingsService({
      downloadPath: path.join(root, 'downloads'),
      maxConcurrent: 2,
      maxRetries: 2,
      namingTemplate: '{title}.{ext}',
      proxyUrl: '',
    });
    assert.equal(service.update({ proxyMode: 'manual', selectedProxyProfileId: 'direct' }).proxyMode, 'direct');
    assert.throws(
      () => service.update({ proxyMode: 'automatic' as never }),
      assertAppError('INVALID_PARAM'),
    );
    assert.equal(service.getStatus().proxyMode, 'direct');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('uses automatic profiles for fresh configuration and preserves PROXY_URL for migration', () => {
  const previousProxy = process.env.PROXY_URL;
  try {
    process.env.PROXY_URL = '';
    assert.equal(loadConfig().proxyMode, 'auto');
    process.env.PROXY_URL = 'http://127.0.0.1:10808';
    assert.equal(loadConfig().proxyMode, 'auto');
    assert.equal(loadConfig().proxyUrl, 'http://127.0.0.1:10808');
  } finally {
    if (previousProxy === undefined) delete process.env.PROXY_URL;
    else process.env.PROXY_URL = previousProxy;
  }
});

test('preserves empty legacy configurations as direct and migrates old system mode to auto', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-empty-legacy-'));
  const db = initDatabase(path.join(root, 'app.db'));
  const defaults = { downloadPath: path.join(root, 'downloads'), maxConcurrent: 2,
    maxRetries: 2, namingTemplate: '{title}.{ext}', proxyMode: 'auto' as const, proxyUrl: '' };
  try {
    db.stmts.upsertSetting.run('proxyUrl', JSON.stringify(''), new Date().toISOString());
    assert.equal(new SettingsService(defaults, db).getStatus().proxyMode, 'direct');
    db.stmts.upsertSetting.run('proxyMode', JSON.stringify('system'), new Date().toISOString());
    assert.equal(new SettingsService(defaults, db).getStatus().proxyMode, 'auto');
    const saved = db.db.prepare("SELECT value FROM app_settings WHERE key = 'proxyMode'").get() as { value: string };
    assert.equal(JSON.parse(saved.value), 'auto');
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('uses stable IDs when profiles are renamed and reordered, and returns defensive copies', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-profile-ids-'));
  try {
    const service = new SettingsService({ downloadPath: path.join(root, 'downloads'),
      maxConcurrent: 2, maxRetries: 2, namingTemplate: '{title}.{ext}', proxyUrl: '' });
    const initial = service.getSettings();
    const renamed = initial.proxyProfiles.filter(profile => profile.id !== 'direct').reverse()
      .map(profile => ({ ...profile, name: profile.id === 'clash' ? '工作代理' : profile.name }));
    const updated = service.update({ proxyMode: 'manual', proxyProfiles: renamed, selectedProxyProfileId: 'clash' });
    assert.equal(updated.proxyUrl, 'http://127.0.0.1:7890');
    assert.equal(updated.proxyProfiles.find(profile => profile.id === 'clash')?.name, '工作代理');
    updated.proxyProfiles[0]!.url = 'http://mutated:1234';
    initial.proxyProfiles[0]!.name = 'mutated';
    assert.equal(service.getSettings().proxyProfiles.some(profile => profile.url.includes('mutated')), false);
    assert.equal(service.getStatus().proxyProfiles.some(profile => profile.name === 'mutated'), false);
    assert.equal(service.getSettings().proxyProfiles.at(-1)?.id, 'direct');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects invalid profiles, duplicate IDs or URLs, and dangling selected IDs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-profile-validation-'));
  try {
    const service = new SettingsService({ downloadPath: path.join(root, 'downloads'),
      maxConcurrent: 2, maxRetries: 2, namingTemplate: '{title}.{ext}', proxyUrl: '' });
    assert.throws(() => service.update({ selectedProxyProfileId: 'missing' }), assertAppError('INVALID_PARAM'));
    for (const profiles of [
      [{ id: 'a', name: 'A', url: 'http://user:secret@host:7890' }],
      [{ id: 'a', name: '', url: 'http://host:7890' }],
      [{ id: 'a', name: 'A', url: '' }],
      [{ id: 'direct', name: '假的直连', url: '' }],
      [{ id: 'a', name: 'A', url: 'http://host:7890' }, { id: 'a', name: 'B', url: 'http://host:10808' }],
      [{ id: 'a', name: 'A', url: 'http://host:7890' }, { id: 'b', name: 'B', url: 'http://host:7890/' }],
    ]) {
      assert.throws(() => service.update({ proxyProfiles: profiles, selectedProxyProfileId: 'a' }), assertAppError('INVALID_PARAM'));
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rolls back a failed proxy migration without overwriting the legacy address', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-migration-rollback-'));
  const db = initDatabase(path.join(root, 'app.db'));
  try {
    db.stmts.upsertSetting.run('proxyUrl', JSON.stringify('http://127.0.0.1:10808'), new Date().toISOString());
    db.db.exec("CREATE TRIGGER reject_proxy_migration BEFORE INSERT ON app_settings WHEN NEW.key = 'proxyProfiles' BEGIN SELECT RAISE(ABORT, 'forced migration failure'); END;");
    const service = new SettingsService({ downloadPath: path.join(root, 'downloads'),
      maxConcurrent: 2, maxRetries: 2, namingTemplate: '{title}.{ext}', proxyUrl: '' }, db);
    assert.equal(service.getStatus().proxyMode, 'auto');
    assert.equal(service.getStatus().proxyProfiles[0]?.name, '默认');
    const rows = db.stmts.getSettings.all() as Array<{ key: string; value: string }>;
    assert.deepEqual(rows.map(row => ({ ...row })), [{ key: 'proxyUrl', value: JSON.stringify('http://127.0.0.1:10808') }]);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('does not replace malformed saved profile data during startup', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-invalid-profile-'));
  const db = initDatabase(path.join(root, 'app.db'));
  try {
    db.stmts.upsertSetting.run('proxyProfiles', 'not json', new Date().toISOString());
    const service = new SettingsService({ downloadPath: path.join(root, 'downloads'),
      maxConcurrent: 2, maxRetries: 2, namingTemplate: '{title}.{ext}', proxyUrl: '' }, db);
    assert.equal(service.getStatus().proxyMode, 'direct');
    const row = db.db.prepare("SELECT value FROM app_settings WHERE key = 'proxyProfiles'").get() as { value: string };
    assert.equal(row.value, 'not json');
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('does not migrate over a legacy address whose JSON cannot be read', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-invalid-legacy-'));
  const db = initDatabase(path.join(root, 'app.db'));
  try {
    db.stmts.upsertSetting.run('proxyUrl', 'malformed legacy value', new Date().toISOString());
    new SettingsService({ downloadPath: path.join(root, 'downloads'), maxConcurrent: 2,
      maxRetries: 2, namingTemplate: '{title}.{ext}', proxyUrl: '' }, db);
    const rows = db.stmts.getSettings.all() as Array<{ key: string; value: string }>;
    assert.deepEqual(rows.map(row => ({ ...row })), [{ key: 'proxyUrl', value: 'malformed legacy value' }]);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects unsafe or invalid application settings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-'));
  try {
    const service = new SettingsService({
      downloadPath: path.join(root, 'downloads'),
      maxConcurrent: 2,
      maxRetries: 2,
      namingTemplate: '{title}.{ext}',
      proxyUrl: '',
    });

    assert.throws(() => service.update({ downloadPath: 'relative/downloads' }), assertAppError('PATH_NOT_ALLOWED'));
    assert.throws(() => service.update({ maxConcurrent: 0 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ maxConcurrent: 9 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ maxRetries: -1 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ maxRetries: 6 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ gentleRateLimitMbps: 0 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ gentleRateLimitMbps: 11 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ gentleCooldownSeconds: 9 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ gentleCooldownSeconds: 301 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ gentleBatchLimit: 0 }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ gentleBatchLimit: 51 }), assertAppError('INVALID_PARAM'));
    assert.throws(
      () => service.update({ namingTemplate: '../outside/{title}.{ext}' }),
      assertAppError('PATH_NOT_ALLOWED'),
    );
    assert.throws(
      () => service.update({ namingTemplate: '{course}/{unknown}/{title}.{ext}' }),
      assertAppError('INVALID_PARAM'),
    );
    assert.throws(
      () => service.update({ namingTemplate: '{course}/{date}.mp4' }),
      assertAppError('INVALID_PARAM'),
    );
    assert.throws(() => service.update({ proxyUrl: 'ftp://127.0.0.1:21' }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ proxyUrl: 'http://user:secret@127.0.0.1:7890' }), assertAppError('INVALID_PARAM'));
    assert.throws(() => service.update({ proxyUrl: 'http://127.0.0.1:7890/path' }), assertAppError('INVALID_PARAM'));
    assert.equal(service.update({ proxyUrl: '  socks5h://127.0.0.1:1080  ' }).proxyUrl, 'socks5h://127.0.0.1:1080');
    assert.equal(service.update({ proxyUrl: '   ' }).proxyUrl, '');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('falls back to the default directory when a persisted path is unavailable', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-settings-'));
  const db = initDatabase(path.join(root, 'data', 'app.db'));
  try {
    const unavailablePath = path.join(root, 'not-a-directory');
    const defaultPath = path.join(root, 'default-downloads');
    fs.writeFileSync(unavailablePath, 'file blocks directory creation');
    const updatedAt = new Date().toISOString();
    db.stmts.upsertSetting.run('downloadPath', JSON.stringify(unavailablePath), updatedAt);
    db.stmts.upsertSetting.run('maxConcurrent', JSON.stringify(5), updatedAt);

    const status = new SettingsService(
      {
        downloadPath: defaultPath,
        maxConcurrent: 2,
        maxRetries: 2,
        namingTemplate: '{title}.{ext}',
        proxyUrl: '',
      },
      db,
    ).getStatus();

    assert.equal(status.downloadPath, path.resolve(defaultPath));
    assert.equal(status.maxConcurrent, 5);
    assert.equal(fs.statSync(defaultPath).isDirectory(), true);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
