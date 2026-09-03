#!/usr/bin/env node
// 开发模式：编译 Node 侧 -> 启动 Vite dev server -> 启动 Electron 加载 dev URL。
// UI 改动由 Vite HMR 生效；主进程/服务层改动需要重新运行本脚本。
import { spawn, spawnSync } from 'node:child_process';
import process from 'node:process';

const devPort = 5199;
const devUrl = `http://localhost:${devPort}`;

// detached 让子进程自成进程组，退出时按进程组终止整棵树，
// 避免 npm exec 不转发信号导致 vite/electron 残留、端口被占。
function run(command, args, options = {}) {
  return spawn(command, args, { stdio: 'inherit', detached: true, ...options });
}

function killTree(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode) {
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
}

console.log('[desktop-dev] 编译 Node 侧代码 (tsc)…');
const build = spawnSync('npx', ['tsc', '-p', 'tsconfig.json'], { stdio: 'inherit' });
if (build.status !== 0) {
  console.error('[desktop-dev] tsc 编译失败');
  process.exit(build.status ?? 1);
}

console.log('[desktop-dev] 启动 Vite dev server…');
const vite = run('npx', ['vite', '--config', 'ui/vite.config.ts']);

let electron;
let shuttingDown = false;

const shutdown = (code = 0) => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  killTree(vite);
  killTree(electron);
  process.exit(code);
};

// Vite 崩掉（常见：端口被占用）时立即退出，不再空转等 30 秒超时
vite.on('exit', () => {
  if (!shuttingDown) {
    console.error('[desktop-dev] Vite dev server 已退出（常见原因：端口 5199 被占用，可执行 lsof -nP -i :5199 排查）');
    shutdown(1);
  }
});

const waitForServer = async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(devUrl, { method: 'HEAD' });
      if (response.ok) {
        return;
      }
    } catch {
      // server not ready yet
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Vite dev server 未在 ${devUrl} 就绪`);
};

try {
  await waitForServer();
} catch (error) {
  console.error(String(error));
  shutdown(1);
}

console.log(`[desktop-dev] 启动 Electron（${devUrl}）…`);
electron = run('npx', ['electron', '.'], {
  env: { ...process.env, ELECTRON_DEV_URL: devUrl },
});

electron.on('exit', () => shutdown(0));

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('SIGHUP', () => shutdown(0));
