import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('package scripts 支持 dev 快速调试 CLI', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));

  assert.equal(packageJson.bin['easy-schedule'], 'dist/cli.js');
  assert.equal(packageJson.scripts.dev, 'tsx src/cli.ts');
});

test('package 暴露独立排班 Agent 入口', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));

  assert.equal(packageJson.bin['easy-schedule-agent'], 'dist/agent-cli.js');
  assert.equal(packageJson.scripts.agent, 'tsx src/agent-cli.ts');
  assert.ok(packageJson.dependencies['@earendil-works/pi-agent-core']);
  assert.ok(packageJson.dependencies['@earendil-works/pi-ai']);
});

test('package 提供发布前检查脚本', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));

  assert.equal(packageJson.scripts.check, 'npm test && npm run build && npm pack --dry-run --cache ./.npm-cache');
});

test('package 发布内容限制为构建产物和说明文档', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));

  assert.deepEqual(packageJson.files, ['dist', 'README.md']);
});
