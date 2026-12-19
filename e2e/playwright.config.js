// Playwright 本机 E2E 配置(只留本地,不接 CI,不下载浏览器)
// 后端由 webServer 拉起:真实 server/src/index.js + 独立临时 DATA_DIR + 进程内模拟行情上游
// 浏览器默认用本机已安装的 Chrome(channel=chrome),可用 E2E_CHANNEL=msedge 切换,无需 playwright install
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 18090);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  globalTeardown: './global-teardown.js',
  // 所有用例共用一份真实后端数据(临时 DATA_DIR),串行执行避免互相重置/下单打架
  workers: 1,
  fullyParallel: false,
  timeout: 30_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  use: {
    baseURL,
    channel: process.env.E2E_CHANNEL || 'chrome',
    headless: process.env.E2E_HEADED !== '1',
    locale: 'zh-CN',
    viewport: { width: 1360, height: 900 },
    actionTimeout: 10_000,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  webServer: {
    // cwd 默认是本配置文件所在目录(e2e/);--import 先于服务端模块加载,把上游 fetch 换成本地模拟
    command: 'node --import ./upstream-mock.mjs ./start-server.mjs',
    url: `${baseURL}/api/meta/status`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
