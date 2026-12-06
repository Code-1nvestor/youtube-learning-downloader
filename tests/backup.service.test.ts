import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initDatabase } from '../server/db/database.ts';
import { rowToTask, taskToRow, type TaskRow } from '../server/db/task-serializer.ts';
import { BackupService, validateBackupDocument } from '../server/services/backup.service.ts';
import { SettingsService } from '../server/services/settings.service.ts';
import type { DownloadTask, QueueStatus } from '../server/types/download.ts';

function makeTask(root: string, id: string, status: DownloadTask['status']): DownloadTask {
  return {
    id,
    videoId: 'YE7VzlLtp-4',
    title: `课程 ${id}`,
    formatId: 'bestvideo+bestaudio',
    container: 'mp4',
    outputPath: path.join(root, `${id}.mp4`),
    subtitleLangs: ['zh-Hans'],
    subtitleMode: 'separate',
    autoSubtitle: true,
    status,
    progress: status === 'completed' ? 100 : 42,
    speed: status === 'downloading' ? '2MiB/s' : '',
    eta: status === 'downloading' ? '00:20' : '',
    downloadedBytes: 42,
    totalBytes: 100,
    estimatedBytes: 100,
    retryCount: 0,
    maxRetries: 2,
    createdAt: '2026-08-01T00:00:00.000Z',
    ...(status === 'completed' ? { completedAt: '2026-08-01T00:01:00.000Z' } : {}),
  };
}

function emptyQueue(tasks: DownloadTask[] = []): QueueStatus {
  return { tasks, active: 0, waiting: 0, completed: 0, failed: 0 };
}

test('exports settings and tasks without Cookie material', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-backup-export-'));
  const downloadPath = path.join(tempDir, 'downloads');
  const db = initDatabase(path.join(tempDir, 'app.db'));
  try {
    const settings = new SettingsService({
      downloadPath,
      maxConcurrent: 2,
      maxRetries: 2,
      namingTemplate: '{date}_{title}.{ext}',
      proxyUrl: '',
    }, db);
    settings.update({ maxConcurrent: 3 });
    db.stmts.upsertTask.run(taskToRow(makeTask(downloadPath, 'completed-one', 'completed')));
    const service = new BackupService({
      db,
      getSettings: () => settings.getSettings(),
      getQueueStatus: () => emptyQueue(),
      appVersion: '0.22.0-test',
    });

    const backup = service.createBackup();
    assert.equal(backup.format, 'youtube-learning-downloader-backup');
    assert.equal(backup.version, 1);
    assert.equal(backup.appVersion, '0.22.0-test');
    assert.equal(backup.cookieIncluded, false);
    assert.equal(backup.data.settings.maxConcurrent, 3);
    assert.equal(backup.data.settings.proxyMode, 'direct');
    assert.equal(backup.data.settings.gentleMode, true);
    assert.equal(backup.data.settings.gentleRateLimitMbps, 2);
    assert.equal(backup.data.settings.gentleCooldownSeconds, 30);
    assert.equal(backup.data.settings.gentleBatchLimit, 20);
    assert.equal(backup.data.tasks[0]?.id, 'completed-one');
    assert.doesNotMatch(JSON.stringify(backup), /cookie(source|file|browser|content)/i);
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('accepts legacy backups without gentle settings and fills safe defaults', () => {
  const legacy = {
    format: 'youtube-learning-downloader-backup',
    version: 1,
    appVersion: '0.10.0-test',
    exportedAt: '2026-08-01T00:00:00.000Z',
    cookieIncluded: false,
    data: {
      settings: {
        downloadPath: path.resolve('legacy-downloads'),
        maxConcurrent: 2,
        maxRetries: 2,
        namingTemplate: '{title}.{ext}',
        proxyUrl: '',
      },
      tasks: [],
    },
  };
  const validated = validateBackupDocument(legacy);
  assert.equal(validated.data.settings.gentleMode, true);
  assert.equal(validated.data.settings.gentleRateLimitMbps, 2);
  assert.equal(validated.data.settings.gentleCooldownSeconds, 30);
  assert.equal(validated.data.settings.gentleBatchLimit, 20);
  assert.equal(validated.data.settings.proxyMode, 'direct');
});

test('migrates a legacy backup address into an automatic default profile', () => {
  const backup = {
    format: 'youtube-learning-downloader-backup',
    version: 1,
    appVersion: '0.25.2-test',
    exportedAt: '2026-10-06T00:00:00.000Z',
    cookieIncluded: false,
    data: {
      settings: {
        downloadPath: path.resolve('legacy-downloads'),
        maxConcurrent: 2,
        maxRetries: 2,
        namingTemplate: '{title}.{ext}',
        proxyUrl: 'http://127.0.0.1:10808',
      },
      tasks: [],
    },
  };
  const validated = validateBackupDocument(backup);
  assert.equal(validated.data.settings.proxyMode, 'auto');
  assert.equal(validated.data.settings.proxyUrl, 'http://127.0.0.1:10808');
  assert.equal(validated.data.settings.proxyProfiles[0]?.name, '默认');
  assert.equal(validated.data.settings.proxyProfiles.filter(profile => profile.url === 'http://127.0.0.1:10808').length, 1);
});

test('validates explicit proxy modes while preserving their saved manual address', () => {
  const backup = {
    format: 'youtube-learning-downloader-backup',
    version: 1,
    appVersion: '0.25.2-test',
    exportedAt: '2026-10-06T00:00:00.000Z',
    cookieIncluded: false,
    data: {
      settings: {
        downloadPath: path.resolve('backup-downloads'),
        maxConcurrent: 2,
        maxRetries: 2,
        namingTemplate: '{title}.{ext}',
        proxyMode: 'auto',
        proxyUrl: 'http://127.0.0.1:10808',
        proxyProfiles: [{ id: 'work', name: '工作代理', url: 'http://127.0.0.1:10808' }],
        selectedProxyProfileId: 'work',
      },
      tasks: [],
    },
  };
  for (const mode of ['auto', 'manual', 'direct']) {
    backup.data.settings.proxyMode = mode;
    const settings = validateBackupDocument(backup).data.settings;
    assert.equal(settings.proxyMode, mode);
    assert.equal(settings.proxyUrl, 'http://127.0.0.1:10808');
  }
  backup.data.settings.proxyMode = 'unknown';
  assert.throws(() => validateBackupDocument(backup), /代理模式仅支持/);
  backup.data.settings.proxyMode = 'manual';
  backup.data.settings.selectedProxyProfileId = 'missing';
  assert.throws(() => validateBackupDocument(backup), /选中的代理档位不存在/);
});

test('restores atomically and converts runnable backup tasks to paused', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-backup-restore-'));
  const downloadPath = path.join(tempDir, 'downloads');
  const db = initDatabase(path.join(tempDir, 'app.db'));
  try {
    const settings = new SettingsService({
      downloadPath,
      maxConcurrent: 1,
      maxRetries: 1,
      namingTemplate: '{title}.{ext}',
      proxyUrl: '',
    }, db);
    const oldTask = makeTask(downloadPath, 'old-task', 'failed');
    db.stmts.upsertTask.run(taskToRow(oldTask));
    const service = new BackupService({
      db,
      getSettings: () => settings.getSettings(),
      getQueueStatus: () => emptyQueue(),
      appVersion: '0.22.0-test',
    });
    const backup = service.createBackup();
    backup.data.settings.maxRetries = 4;
    backup.data.settings.proxyMode = 'auto';
    backup.data.settings.selectedProxyProfileId = 'v2rayn';
    backup.data.settings.proxyUrl = 'http://127.0.0.1:10808';
    backup.data.settings.gentleMode = false;
    backup.data.settings.gentleRateLimitMbps = 4;
    backup.data.settings.gentleCooldownSeconds = 60;
    backup.data.settings.gentleBatchLimit = 10;
    backup.data.tasks = [
      makeTask(downloadPath, 'finished', 'completed'),
      makeTask(downloadPath, 'was-running', 'downloading'),
      { ...makeTask(downloadPath, 'was-retrying', 'retrying'), nextRetryAt: '2026-08-01T00:10:00.000Z' },
    ];

    const inspected = service.inspectBackup(backup);
    assert.equal(inspected.taskCount, 3);
    assert.equal(inspected.willPauseCount, 2);
    assert.equal(inspected.relocatedTaskCount, 0);
    const restored = service.restoreBackup(backup);
    assert.equal(restored.restored, true);
    assert.equal(restored.restartRequired, true);

    const rows = db.db.prepare('SELECT * FROM download_tasks ORDER BY id').all() as unknown as TaskRow[];
    const tasks = rows.map(rowToTask);
    assert.deepEqual(tasks.map((task) => task.id), ['finished', 'was-retrying', 'was-running']);
    assert.equal(tasks.find((task) => task.id === 'was-running')?.status, 'paused');
    assert.equal(tasks.find((task) => task.id === 'was-retrying')?.status, 'paused');
    assert.equal(tasks.find((task) => task.id === 'was-retrying')?.nextRetryAt, undefined);
    assert.equal(db.stmts.getTaskById.get('old-task'), undefined);
    const savedRetries = db.db.prepare("SELECT value FROM app_settings WHERE key = 'maxRetries'").get() as { value: string };
    assert.equal(JSON.parse(savedRetries.value), 4);
    const savedGentleRows = db.db.prepare(
      "SELECT key, value FROM app_settings WHERE key IN ('gentleMode', 'gentleRateLimitMbps', 'gentleCooldownSeconds', 'gentleBatchLimit')",
    ).all() as Array<{ key: string; value: string }>;
    const savedGentle = new Map(savedGentleRows.map((row) => [row.key, JSON.parse(row.value)]));
    assert.equal(savedGentle.get('gentleMode'), false);
    assert.equal(savedGentle.get('gentleRateLimitMbps'), 4);
    assert.equal(savedGentle.get('gentleCooldownSeconds'), 60);
    assert.equal(savedGentle.get('gentleBatchLimit'), 10);
    const reloaded = new SettingsService({
      downloadPath,
      maxConcurrent: 1,
      maxRetries: 1,
      namingTemplate: '{title}.{ext}',
      proxyUrl: '',
    }, db).getSettings();
    assert.equal(reloaded.proxyMode, 'auto');
    assert.equal(reloaded.proxyUrl, 'http://127.0.0.1:10808');
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('normalizes legacy system mode in backups without importing runtime proxy state', () => {
  const legacy = {
    format: 'youtube-learning-downloader-backup', version: 1, appVersion: 'unreleased-test',
    exportedAt: '2026-10-17T00:00:00.000Z', cookieIncluded: false,
    data: { settings: { downloadPath: path.resolve('backup-downloads'), maxConcurrent: 2,
      maxRetries: 2, namingTemplate: '{title}.{ext}', proxyMode: 'system', proxyUrl: '' }, tasks: [] },
  };
  const settings = validateBackupDocument(legacy).data.settings;
  assert.equal(settings.proxyMode, 'auto');
  assert.equal(settings.proxyProfiles.length, 3);
  assert.equal(settings.selectedProxyProfileId, 'direct');
});

test('rejects malformed profile backups and keeps validated profiles independent of input', () => {
  const backup = {
    format: 'youtube-learning-downloader-backup', version: 1, appVersion: 'test',
    exportedAt: '2026-10-17T00:00:00.000Z', cookieIncluded: false,
    data: { settings: { downloadPath: path.resolve('backup-downloads'), maxConcurrent: 2,
      maxRetries: 2, namingTemplate: '{title}.{ext}', proxyMode: 'manual', proxyUrl: '',
      proxyProfiles: [{ id: 'work', name: '工作', url: 'http://127.0.0.1:7890' }],
      selectedProxyProfileId: 'work' }, tasks: [] },
  };
  const validated = validateBackupDocument(backup);
  backup.data.settings.proxyProfiles[0]!.name = 'changed';
  assert.equal(validated.data.settings.proxyProfiles[0]?.name, '工作');
  assert.equal(validated.data.settings.proxyUrl, 'http://127.0.0.1:7890');
  backup.data.settings.proxyProfiles[0]!.url = 'http://user:secret@host:7890';
  assert.throws(() => validateBackupDocument(backup), /不能包含账号或密码/);
});

test('rejects unsafe backups and refuses restore while work is running', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-backup-guard-'));
  const downloadPath = path.join(tempDir, 'downloads');
  const db = initDatabase(path.join(tempDir, 'app.db'));
  try {
    const settings = new SettingsService({
      downloadPath,
      maxConcurrent: 1,
      maxRetries: 1,
      namingTemplate: '{title}.{ext}',
      proxyUrl: '',
    }, db);
    const running = makeTask(downloadPath, 'current', 'downloading');
    const service = new BackupService({
      db,
      getSettings: () => settings.getSettings(),
      getQueueStatus: () => emptyQueue([running]),
      appVersion: '0.22.0-test',
    });
    const backup = service.createBackup();
    backup.data.tasks = [makeTask(downloadPath, 'incoming', 'completed')];
    assert.throws(() => service.restoreBackup(backup), /请先暂停或取消/);

    const idleService = new BackupService({
      db,
      getSettings: () => settings.getSettings(),
      getQueueStatus: () => emptyQueue(),
      appVersion: '0.22.0-test',
    });
    const relocated = structuredClone(backup);
    relocated.data.tasks[0] = makeTask(path.join(tempDir, 'outside'), 'incoming-failed', 'failed');
    assert.equal(idleService.inspectBackup(relocated).relocatedTaskCount, 1);
    idleService.restoreBackup(relocated);
    const relocatedRow = db.stmts.getTaskById.get('incoming-failed') as unknown as TaskRow;
    const relocatedTask = rowToTask(relocatedRow);
    assert.match(relocatedTask.outputPath, /downloads[\\/]已恢复任务[\\/]/);

    const unsafe = structuredClone(backup);
    unsafe.data.tasks[0]!.id = '../unsafe';
    assert.throws(() => idleService.inspectBackup(unsafe), /不能安全用于任务目录/);
    assert.throws(
      () => idleService.inspectBackup({ ...backup, cookieIncluded: true }),
      /敏感 Cookie/,
    );
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('rolls the database back when a restore write fails', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-backup-rollback-'));
  const downloadPath = path.join(tempDir, 'downloads');
  const db = initDatabase(path.join(tempDir, 'app.db'));
  try {
    const settings = new SettingsService({
      downloadPath,
      maxConcurrent: 1,
      maxRetries: 1,
      namingTemplate: '{title}.{ext}',
      proxyUrl: '',
    }, db);
    const original = makeTask(downloadPath, 'original', 'completed');
    db.stmts.upsertTask.run(taskToRow(original));
    const service = new BackupService({
      db,
      getSettings: () => settings.getSettings(),
      getQueueStatus: () => emptyQueue(),
      appVersion: '0.22.0-test',
    });
    const backup = service.createBackup();
    backup.data.tasks = [makeTask(downloadPath, 'forced-failure', 'completed')];
    db.db.exec(`
      CREATE TRIGGER reject_forced_restore
      BEFORE INSERT ON download_tasks
      WHEN NEW.id = 'forced-failure'
      BEGIN
        SELECT RAISE(ABORT, 'forced restore failure');
      END;
    `);

    assert.throws(() => service.restoreBackup(backup), /原有数据已保留/);
    assert.ok(db.stmts.getTaskById.get('original'));
    assert.equal(db.stmts.getTaskById.get('forced-failure'), undefined);
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
