/**
 * 一次跑完：截图 + 量布局（**同一套视口条件**，避免两边对不上）。
 *
 * 用法：node scripts/shot.mjs <url> <输出png> [宽] [高]
 */

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const url = process.argv[2] ?? 'http://localhost:8087/';
const outPng = process.argv[3] ?? 'shot.png';
const width = Number(process.argv[4] ?? 430);
const height = Number(process.argv[5] ?? 932);
/** 可选：点一下含这个文字的元素（用来切到别的规则集） */
const clickText = process.argv[6] ?? '';
const port = 9224;

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const edge = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--remote-debugging-port=${port}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);
process.on('exit', () => edge.kill());

let target = null;
for (let i = 0; i < 40; i += 1) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = list.find((t) => t.type === 'page');
    if (target) break;
  } catch {
    /* 还没起来 */
  }
}
if (!target) {
  console.error('连不上 DevTools');
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
function send(method, params = {}) {
  const msgId = ++id;
  ws.send(JSON.stringify({ id: msgId, method, params }));
  return new Promise((resolve) => pending.set(msgId, resolve));
}
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
  }
});
await new Promise((r) => ws.addEventListener('open', r));

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: 2,
  mobile: true,
});
await send('Page.navigate', { url });
await sleep(7000);

// 点一下目标（切规则集）
if (clickText) {
  await send('Runtime.evaluate', {
    expression: `(() => {
      const el = [...document.querySelectorAll('*')].find(e => (e.textContent||'').trim() === ${JSON.stringify(clickText)});
      if (el) { el.click(); return '点了'; }
      return '没找到';
    })()`,
    returnByValue: true,
  });
  await sleep(2500);
}

// 量
const measure = await send('Runtime.evaluate', {
  expression: `(() => {
    const vw = document.documentElement.clientWidth;
    const out = [];
    const walk = (el, depth) => {
      const r = el.getBoundingClientRect();
      const boxWide = r.width > vw + 1 || r.right > vw + 1;
      const contentWide = el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0;
      if (boxWide || contentWide) {
        out.push({
          depth,
          kind: boxWide ? '盒子溢出' : '内容溢出',
          w: Math.round(r.width), scrollW: el.scrollWidth, clientW: el.clientWidth,
          left: Math.round(r.left),
          text: (el.textContent||'').trim().slice(0,28),
        });
      }
      for (const c of el.children) walk(c, depth + 1);
    };
    walk(document.body, 0);
    return JSON.stringify({ vw, bodyScrollW: document.body.scrollWidth, offenders: out.slice(0,15) });
  })()`,
  returnByValue: true,
});
console.log('布局：', measure?.result?.value);

// 截图（同一套模拟）
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
if (shot?.data) {
  mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
  writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
  console.log('截图：', outPng);
}

ws.close();
edge.kill();
process.exit(0);
