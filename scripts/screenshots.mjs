#!/usr/bin/env node
// 真机截图脚本（形式 B 材料 4）：用本机 Chrome/Chromium 无头模式截真实页面。
// 用法：先 npm start（或部署后设 BASE_URL），再 npm run screenshots
//   BASE_URL=https://你的部署域名 npm run screenshots
//   CHROME_PATH=/path/to/chrome npm run screenshots
// 无 Chrome 时直接报错退出（不生成如实标注真截图的预览图）；docs/screenshots 现有 PNG 为占位预览，不能替代。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'screenshots-real');
const base = (process.env.BASE_URL || 'http://localhost:8765').replace(/\/$/, '');
const kw = process.env.SHOT_KW || '银丝面馆';
const city = process.env.SHOT_CITY || '常州';

const candidates = [
  process.env.CHROME_PATH,
  'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
].filter(Boolean);
const chrome = candidates.find((c) => {
  const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
  return !r.error && r.status === 0;
});
if (!chrome) {
  console.error('未找到 Chrome/Chromium：请安装 Chrome 或设 CHROME_PATH 后重试。本脚本不会生成假截图。');
  process.exit(2);
}

// 先探活，避免截到错误页还当成功
try {
  const h = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
  if (!h.ok) throw new Error(`health ${h.status}`);
  console.log('health ok:', (await h.text()).slice(0, 200));
} catch (e) {
  console.error(`服务不可达（${base}/api/health）：${e.message}。先 npm start 或设 BASE_URL 为部署域名。`);
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });
const shots = [
  ['01-晴天白天-真实探店.png', `/?world=spaceship&scene=day&kw=${encodeURIComponent(kw)}&city=${encodeURIComponent(city)}&autoprobe=1`],
  ['02-深夜夜宵.png', `/?world=spaceship&scene=night&kw=${encodeURIComponent(kw)}&city=${encodeURIComponent(city)}&autoprobe=1`],
  ['03-雨天赶时间.png', `/?world=spaceship&scene=rain&kw=${encodeURIComponent(kw)}&city=${encodeURIComponent(city)}&autoprobe=1`],
  ['04-暗巷拒答.png', `/?world=spaceship&scene=night&kw=${encodeURIComponent(process.env.SHOT_DARK_KW || kw)}&city=${encodeURIComponent(city)}&autoprobe=1`],
  ['05-真实探店决策卡.png', `/?world=spaceship&scene=day&kw=${encodeURIComponent(kw)}&city=${encodeURIComponent(city)}&autoprobe=1`],
  ['06-首页全景.png', '/?world=spaceship']
];
for (const [file, urlPath] of shots) {
  const out = path.join(outDir, file);
  // virtual-time-budget 让探店请求与地图渲染在截图前跑完（冷启动约 8s，留足 25s）
  const r = spawnSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--window-size=1440,900', '--virtual-time-budget=25000',
    `--screenshot=${out}`, base + urlPath
  ], { encoding: 'utf8', timeout: 90000 });
  const ok = fs.existsSync(out) && fs.statSync(out).size > 10000;
  console.log(ok ? `OK ${file} (${fs.statSync(out).size} bytes)` : `FAIL ${file}: ${(r.stderr || '').slice(0, 300)}`);
  if (!ok) process.exitCode = 1;
}
console.log('截图目录:', outDir);
console.log('提交前人工核对：决策卡可读、真实数据徽章可见、无 Key 明文入镜；暗巷拒答图默认同店深夜情境，若未触发拒答请用 SHOT_DARK_KW 指定深夜无亮灯地标的店重截，人工核对拒答卡可见。');
