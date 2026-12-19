// 所有 E2E 用例结束后清理后端临时数据目录
// (Windows 下 Playwright 结束时强杀 webServer 进程,start-server.mjs 的 exit 钩子不一定有机会执行)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default async function globalTeardown() {
  fs.rmSync(path.join(os.tmpdir(), 'stock-learning-e2e'), { recursive: true, force: true });
}
