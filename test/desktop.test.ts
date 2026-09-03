import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppSettingsStore } from '../src/desktop/app-settings.js';
import { createWorkspaceWatcher } from '../src/desktop/workspace-watcher.js';

test('app settings store tracks recent workspaces without duplicates', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'easy-schedule-settings-')), 'settings.json');
  const store = createAppSettingsStore(path);

  const first = await store.addRecentWorkspace('/tmp/project-a');
  assert.equal(first.recentWorkspaces.length, 1);
  assert.equal(first.recentWorkspaces[0].name, 'project-a');

  await store.addRecentWorkspace('/tmp/project-b');
  await store.addRecentWorkspace('/tmp/project-a');
  const reloaded = await store.load();
  assert.deepEqual(
    reloaded.recentWorkspaces.map((item) => item.path),
    ['/tmp/project-a', '/tmp/project-b'],
  );

  const removed = await store.removeRecentWorkspace('/tmp/project-b');
  assert.deepEqual(
    removed.recentWorkspaces.map((item) => item.path),
    ['/tmp/project-a'],
  );
});

test('app settings store caps recent workspaces', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'easy-schedule-settings-cap-')), 'settings.json');
  const store = createAppSettingsStore(path);

  for (let index = 0; index < 10; index += 1) {
    await store.addRecentWorkspace(`/tmp/project-${index}`);
  }

  const data = await store.load();
  assert.equal(data.recentWorkspaces.length, 8);
  assert.equal(data.recentWorkspaces[0].path, '/tmp/project-9');
});

test('app settings store tolerates missing file', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'easy-schedule-settings-missing-')), 'settings.json');
  const data = await createAppSettingsStore(path).load();
  assert.deepEqual(data, { recentWorkspaces: [], features: { feishuEnabled: false, agentEnabled: false } });
});

test('workspace watcher reports relevant file changes with debounce', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-watcher-'));
  const seen: string[] = [];
  const watcher = createWorkspaceWatcher(dir, (files) => {
    seen.push(...files);
  });

  await new Promise((resolve) => setTimeout(resolve, 50));
  await writeFile(join(dir, 'schedule.yml'), 'staff: {}\n');
  await writeFile(join(dir, 'notes.txt'), 'ignored');
  await new Promise((resolve) => setTimeout(resolve, 800));
  watcher.stop();

  assert.ok(seen.some((file) => file.endsWith('schedule.yml')), `should see schedule.yml change, got: ${seen.join(',')}`);
  assert.ok(!seen.some((file) => file.endsWith('notes.txt')));
});

test('workspace watcher survives missing directory', async () => {
  const watcher = createWorkspaceWatcher(join(await mkdtemp(join(tmpdir(), 'easy-schedule-watcher-none-')), 'missing'), () => undefined);
  watcher.stop();
  assert.ok(true);
});

test('watcher stop prevents further notifications', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'easy-schedule-watcher-stop-'));
  const seen: string[] = [];
  const watcher = createWorkspaceWatcher(dir, (files) => {
    seen.push(...files);
  });

  watcher.stop();
  await writeFile(join(dir, 'calendar.yml'), 'year: 2026\n');
  await new Promise((resolve) => setTimeout(resolve, 500));

  assert.equal(seen.length, 0);
  await readFile(join(dir, 'calendar.yml'), 'utf8');
});

test('app settings store saves and updates agent settings', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'easy-schedule-agent-settings-')), 'settings.json');
  const store = createAppSettingsStore(path);

  const updated = await store.updateAgentSettings({
    mode: 'readonly',
    provider: 'deepseek',
    model: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-test-key',
  });

  assert.deepEqual(updated.agent, {
    mode: 'readonly',
    provider: 'deepseek',
    model: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-test-key',
  });

  const reloaded = await store.load();
  assert.equal(reloaded.agent?.mode, 'readonly');
  assert.equal(reloaded.agent?.provider, 'deepseek');
  assert.equal(reloaded.agent?.model, 'deepseek-chat');
  assert.equal(reloaded.agent?.apiKey, 'sk-test-key');
});

test('app settings store saves and updates feature flags', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'easy-schedule-features-settings-')), 'settings.json');
  const store = createAppSettingsStore(path);

  const initial = await store.load();
  assert.deepEqual(initial.features, { feishuEnabled: false, agentEnabled: false });

  const updatedFeishu = await store.updateFeatureFlags({ feishuEnabled: true });
  assert.equal(updatedFeishu.features?.feishuEnabled, true);
  assert.equal(updatedFeishu.features?.agentEnabled, false);

  const updatedAgent = await store.updateFeatureFlags({ agentEnabled: true });
  assert.equal(updatedAgent.features?.feishuEnabled, true);
  assert.equal(updatedAgent.features?.agentEnabled, true);

  const closedFeishu = await store.updateFeatureFlags({ feishuEnabled: false });
  assert.equal(closedFeishu.features?.feishuEnabled, false);
  assert.equal(closedFeishu.features?.agentEnabled, true);

  const reloaded = await store.load();
  assert.deepEqual(reloaded.features, { feishuEnabled: false, agentEnabled: true });
});

