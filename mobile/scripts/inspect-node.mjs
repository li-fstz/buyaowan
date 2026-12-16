/**
 * 量某个具体节点：找包含指定文字的元素，打印它的盒子。
 *
 * 用法：node scripts/inspect-node.mjs <url> <要找的文字>
 */

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const url = process.argv[2] ?? 'http://localhost:8086/';
const needle = process.argv[3] ?? '这条规则是';
const width = Number(process.argv[4] ?? 430);
const height = Number(process.argv[5] ?? 932);
const port = 9223;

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

const script = `(() => {
  const all = [...document.querySelectorAll('*')];
  const hit = all.filter(el => (el.textContent||'').includes(${JSON.stringify(needle)}));
  // 取最深的那个（真正装文字的那个）
  const leaf = hit.sort((a,b) => a.children.length - b.children.length)[0];
  if (!leaf) return '没找到';
  const chain = [];
  let el = leaf;
  while (el && el !== document.body) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    chain.push({
      tag: el.tagName,
      w: Math.round(r.width),
      left: Math.round(r.left),
      right: Math.round(r.right),
      scrollW: el.scrollWidth,
      clientW: el.clientWidth,
      whiteSpace: cs.whiteSpace,
      overflow: cs.overflow,
      wordBreak: cs.wordBreak,
      overflowWrap: cs.overflowWrap,
      flexShrink: cs.flexShrink,
      minWidth: cs.minWidth,
      text: (el.textContent||'').trim().slice(0,26),
    });
    el = el.parentElement;
  }
  return JSON.stringify({ vw: document.documentElement.clientWidth, chain }, null, 1);
})()`;

const r = await send('Runtime.evaluate', { expression: script, returnByValue: true });
console.log(r?.result?.value ?? JSON.stringify(r));
ws.close();
edge.kill();
process.exit(0);
