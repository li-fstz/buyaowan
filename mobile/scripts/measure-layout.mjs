/**
 * 量布局：找出比视口宽的元素。
 *
 * 靠看截图猜「哪里溢出了」效率太低——直接量。
 * 用 Edge 的 DevTools 协议（CDP）连上去，跑一段 JS 问浏览器。
 *
 * 用法：node scripts/measure-layout.mjs <url> [视口宽]
 */

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const url = process.argv[2] ?? 'http://localhost:8085/';
const width = Number(process.argv[3] ?? 430);
const height = Number(process.argv[4] ?? 932);
const port = 9222;

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${port}`,
    `--window-size=${width},${height}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

process.on('exit', () => edge.kill());

// 等 DevTools 端点起来
let target = null;
for (let i = 0; i < 40; i += 1) {
  await sleep(500);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = await res.json();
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

ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
  }
});

await new Promise((resolve) => ws.addEventListener('open', resolve));

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: 2,
  mobile: true,
});
await send('Page.navigate', { url });
await sleep(6000);

const script = `(() => {
  const vw = document.documentElement.clientWidth;
  const out = [];
  const walk = (el, depth) => {
    const r = el.getBoundingClientRect();
    // 两种溢出：
    //  1. 盒子本身比视口宽
    //  2. 内容比盒子宽（文字溢出自己的盒子——RNW 里 Text 就是这样）
    const boxWide = r.width > vw + 1 || r.right > vw + 1;
    const contentWide = el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0;
    if (boxWide || contentWide) {
      out.push({
        depth,
        kind: boxWide ? '盒子溢出' : '内容溢出',
        tag: el.tagName,
        w: Math.round(r.width),
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
        left: Math.round(r.left),
        text: (el.textContent || '').trim().slice(0, 30),
      });
    }
    for (const c of el.children) walk(c, depth + 1);
  };
  walk(document.body, 0);
  return JSON.stringify({
    vw,
    bodyScrollW: document.body.scrollWidth,
    docScrollW: document.documentElement.scrollWidth,
    offenders: out.slice(0, 25),
  }, null, 1);
})()`;

const result = await send('Runtime.evaluate', {
  expression: script,
  returnByValue: true,
});

console.log(result?.result?.value ?? JSON.stringify(result));
ws.close();
edge.kill();
process.exit(0);
