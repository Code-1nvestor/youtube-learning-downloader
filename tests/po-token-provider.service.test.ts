import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { ChildProcess } from 'node:child_process';
import { PoTokenProviderService } from '../server/services/po-token-provider.service.ts';
import type { PoTokenProviderServiceOptions } from '../server/services/po-token-provider.service.ts';

test('starts a verified versioned provider on loopback and exposes its immutable profile', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-pot-provider-'));
  const providerRoot = path.join(root, 'resources', 'components', 'bgutil');
  const versionRoot = path.join(providerRoot, 'versions', '1.3.2');
  fs.mkdirSync(path.join(versionRoot, 'server', 'node_modules'), { recursive: true });
  fs.mkdirSync(path.join(versionRoot, 'server', 'src'), { recursive: true });
  fs.mkdirSync(path.join(versionRoot, 'server', 'build'), { recursive: true });
  fs.writeFileSync(path.join(versionRoot, 'server', 'build', 'main.js'), '');
  fs.mkdirSync(path.join(versionRoot, 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(providerRoot, 'active.json'), JSON.stringify({
    version: '1.3.2',
    plugin: 'versions/1.3.2/plugin',
    server: 'versions/1.3.2/server',
  }));

  const observed: { command?: string; args?: string[]; cwd?: string; env?: NodeJS.ProcessEnv } = {};
  const child = new EventEmitter() as ChildProcess;
  Object.assign(child, {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    kill: () => true,
  });
  const service = new PoTokenProviderService({
    runtimeBinary: 'C:\\Tools\\node.exe',
    appDataPath: path.join(root, 'app-data'),
    resourcePath: path.join(root, 'resources'),
    allocatePort: async () => 4455,
    ping: async () => ({ ok: true, version: '1.3.2' }),
    spawnProvider: (command, args, options) => {
      observed.command = command;
      observed.args = args;
      observed.cwd = options.cwd;
      return child;
    },
  });

  try {
    const status = await service.start();
    assert.equal(status.available, true);
    assert.equal(status.baseUrl, 'http://127.0.0.1:4455');
    assert.equal(observed.command, 'C:\\Tools\\node.exe');
    assert.match(observed.cwd ?? '', /server$/);
    assert.deepEqual(observed.args, [
      '--import',
      'data:text/javascript,process.defaultApp=true',
      path.join(versionRoot, 'server', 'build', 'main.js'),
      '--port',
      '4455',
    ]);
    assert.deepEqual(service.getRuntimeConfig(), {
      pluginPath: path.join(versionRoot, 'plugin'),
      baseUrl: 'http://127.0.0.1:4455',
      version: '1.3.2',
    });
  } finally {
    service.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects an active manifest that escapes the component directory', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-pot-provider-'));
  const providerRoot = path.join(root, 'resources', 'components', 'bgutil');
  fs.mkdirSync(providerRoot, { recursive: true });
  fs.writeFileSync(path.join(providerRoot, 'active.json'), JSON.stringify({
    version: 'bad',
    plugin: '../outside.zip',
    server: '../outside',
  }));
  const service = new PoTokenProviderService({
    runtimeBinary: 'node',
    appDataPath: path.join(root, 'app-data'),
    resourcePath: path.join(root, 'resources'),
  });
  try {
    assert.equal((await service.start()).available, false);
    assert.equal(service.getRuntimeConfig(), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function startupFixture(options: Partial<PoTokenProviderServiceOptions> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yld-pot-startup-'));
  const component = path.join(root, 'components', 'bgutil');
  fs.mkdirSync(path.join(component, 'server', 'node_modules'), { recursive: true });
  fs.mkdirSync(path.join(component, 'server', 'build'), { recursive: true });
  fs.mkdirSync(path.join(component, 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(component, 'server', 'build', 'main.js'), '');
  fs.writeFileSync(path.join(component, 'active.json'), JSON.stringify({
    version: '1.3.2', plugin: 'plugin', server: 'server',
  }));
  let kills = 0;
  const observed: { command?: string; args?: string[]; cwd?: string; env?: NodeJS.ProcessEnv } = {};
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null,
    kill: () => { kills++; return true; },
  }) as unknown as ChildProcess;
  const service = new PoTokenProviderService({
    appDataPath: root, resourcePath: root,
    allocatePort: async () => 4455,
    spawnProvider: (command, args, spawnOptions) => {
      observed.command = command;
      observed.args = args;
      observed.cwd = spawnOptions.cwd;
      observed.env = spawnOptions.env;
      return child;
    },
    ...options,
  });
  return {
    service, child, observed, get kills() { return kills; },
    cleanup() { service.stop(); fs.rmSync(root, { recursive: true, force: true }); },
  };
}

async function withElectronRuntime<T>(run: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(process.versions, 'electron');
  Object.defineProperty(process.versions, 'electron', {
    configurable: true,
    enumerable: true,
    value: '43.0.0',
    writable: true,
  });
  try {
    return await run();
  } finally {
    if (descriptor) {
      Object.defineProperty(process.versions, 'electron', descriptor);
    } else {
      delete (process.versions as Record<string, unknown>).electron;
    }
  }
}

test('adds the TLS 1.2 cap before --import in the Electron runtime', async () => {
  const fixture = startupFixture({ ping: async () => ({ ok: true, version: '1.3.2' }) });
  try {
    await withElectronRuntime(async () => {
      const status = await fixture.service.start();
      assert.equal(status.available, true);
      assert.ok(fixture.observed.cwd);
      assert.deepEqual(fixture.observed.args, [
        '--tls-max-v1.2',
        '--import',
        'data:text/javascript,process.defaultApp=true',
        path.join(fixture.observed.cwd, 'build', 'main.js'),
        '--port',
        '4455',
      ]);
    });
  } finally { fixture.cleanup(); }
});

test('allows a cold start exceeding the old 15-second deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  let attempts = 0;
  const fixture = startupFixture({ ping: async () => {
    attempts++;
    if (attempts === 1) { t.mock.timers.tick(20_000); return { ok: false }; }
    return { ok: true, version: '1.3.2' };
  } });
  try {
    assert.equal((await fixture.service.start()).available, true);
    assert.equal(attempts, 2);
    assert.equal(fixture.kills, 0);
    assert.ok(fixture.service.getRuntimeConfig());
  } finally { fixture.cleanup(); }
});

test('bounds a stalled start and explains potentially incomplete fallback formats', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const fixture = startupFixture({ ping: async () => {
    t.mock.timers.tick(61_000);
    return { ok: false };
  } });
  try {
    const status = await fixture.service.start();
    assert.equal(status.available, false);
    assert.match(status.message ?? '', /启动超时.*高分辨率/);
    assert.equal(fixture.kills, 1);
    assert.equal(fixture.service.getRuntimeConfig(), undefined);
  } finally { fixture.cleanup(); }
});

test('an asynchronous spawn error returns a failed status without an unhandled error', async () => {
  const fixture = startupFixture({ ping: async () => {
    fixture.child.emit('error', new Error('spawn ENOENT'));
    return { ok: true };
  } });
  try {
    const status = await fixture.service.start();
    assert.equal(status.available, false);
    assert.match(status.message ?? '', /spawn ENOENT/);
    assert.equal(fixture.service.getRuntimeConfig(), undefined);
  } finally { fixture.cleanup(); }
});

test('stopping during a health check cannot revive the stopped provider', async () => {
  const fixture = startupFixture({ ping: async () => {
    fixture.service.stop();
    return { ok: true };
  } });
  try {
    assert.equal((await fixture.service.start()).available, false);
    assert.equal(fixture.service.getRuntimeConfig(), undefined);
    assert.equal(fixture.kills, 1);
  } finally { fixture.cleanup(); }
});

test('Provider strips inherited proxy environment variables while preserving unrelated runtime state', async () => {
  const proxyKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];
  const keys = [...proxyKeys, 'YLD_PROVIDER_TEST_MARKER'];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  const fixture = startupFixture({ ping: async () => ({ ok: true, version: '1.3.2' }) });
  try {
    for (const key of proxyKeys) process.env[key] = 'http://127.0.0.1:9999';
    process.env.YLD_PROVIDER_TEST_MARKER = 'keep-runtime-value';
    assert.equal((await fixture.service.start()).available, true);
    const env = fixture.observed.env;
    assert.ok(env);
    assert.equal(Object.keys(env).some((key) => /^(?:HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)$/i.test(key)), false);
    assert.equal(env.YLD_PROVIDER_TEST_MARKER, 'keep-runtime-value');
    assert.equal(process.env.HTTP_PROXY, 'http://127.0.0.1:9999');
    for (const [key, value] of Object.entries(process.env)) {
      if (!/^(?:HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)$/i.test(key)) assert.equal(env[key], value);
    }
  } finally {
    fixture.cleanup();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
