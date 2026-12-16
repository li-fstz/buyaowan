/**
 * 交互实测：点 chip、删条件、撤销、新建规则——是不是真能用。
 *
 * 用户的反馈是「点了删除就再也加不回来了」，
 * 所以这里专门验证「删除 → 撤销」能回到原样。
 */

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const url = process.argv[2] ?? 'http://localhost:8087/';
const port = 9225;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const edge = spawn(
  EDGE,
  ['--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${port}`, 'about:blank'],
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
  width: 430, height: 932, deviceScaleFactor: 2, mobile: true,
});
await send('Page.navigate', { url });
await sleep(7000);

/** 在页面里跑 JS，返回值 */
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true });
  if (r?.exceptionDetails) return { error: r.exceptionDetails.text };
  return r?.result?.value;
}

/** 点一个文字完全匹配的元素 */
async function clickText(text) {
  return evaluate(`(() => {
    const el = [...document.querySelectorAll('*')].find(e =>
      e.children.length === 0 && (e.textContent||'').trim() === ${JSON.stringify(text)});
    if (!el) return '没找到';
    el.click();
    return '点了';
  })()`);
}

/** 取页面上的一些状态 */
async function state() {
  return evaluate(`(() => {
    const body = document.body.innerText;
    const undo = [...document.querySelectorAll('*')].find(e =>
      e.children.length === 0 && (e.textContent||'').trim() === '↶ 撤销');
    return {
      body,
      undoDisabled: undo ? undo.closest('[aria-disabled="true"]') !== null : null,
    };
  })()`);
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `  ${detail}` : ''}`);
}

console.log('══════ 交互实测 ══════\n');

// ── 1. 初始状态 ──
const s0 = await state();
check('页面渲染出规则标题', s0.body.includes('规则'));
check('显示「这条规则管住 N 天」的结果', /管住 \d+ 天/.test(s0.body));
check('撤销按钮存在但不可用（还没改过）', s0.undoDisabled === true);

// ── 2. 点 chip「六」──
const before = await evaluate(`(() => {
  const m = document.body.innerText.match(/管住 (\\d+) 天/);
  return m ? m[1] : null;
})()`);
await clickText('六');
await sleep(1200);
const s1 = await state();
const after = await evaluate(`(() => {
  const m = document.body.innerText.match(/管住 (\\d+) 天/);
  return m ? m[1] : null;
})()`);
check('点「六」后结果天数变了', before !== after, `${before} → ${after}`);
check('点「六」后撤销可用了', s1.undoDisabled === false);

// ── 3. 删掉能删的条件，再撤销 ──
// 「基础工作日」= (diff (weekday 1..5) 法定假日)
// 「保留」不能删（diff 至少 2 个参数），所以 × 不该出现在它旁边
const deleteButtons = await evaluate(`(() => {
  const xs = [...document.querySelectorAll('*')].filter(e =>
    e.children.length === 0 && (e.textContent||'').trim() === '×');
  return xs.length;
})()`);
check('「保留」条件旁边没有删除按钮（删了就不合法）', deleteButtons === 0, `× 数量 ${deleteButtons}`);

// 切到「法定假日」（or-group，两个孩子 → 能删）
await clickText('法定假日');
await sleep(1200);
const s2a = await state();
const xs2 = await evaluate(`(() => {
  const xs = [...document.querySelectorAll('*')].filter(e =>
    e.children.length === 0 && (e.textContent||'').trim() === '×');
  return xs.length;
})()`);
check('or-group 里的条件有删除按钮', xs2 > 0, `× 数量 ${xs2}`);

const beforeDel = await evaluate(`(() => {
  const m = document.body.innerText.match(/管住 (\\d+) 天/);
  return m ? m[1] : null;
})()`);
await clickText('×');
await sleep(1200);
const afterDel = await evaluate(`(() => {
  const m = document.body.innerText.match(/管住 (\\d+) 天/);
  return m ? m[1] : null;
})()`);
check('删掉条件后结果变了', beforeDel !== afterDel, `${beforeDel} → ${afterDel}`);

// 撤销
await clickText('↶ 撤销');
await sleep(1200);
const afterUndo = await evaluate(`(() => {
  const m = document.body.innerText.match(/管住 (\\d+) 天/);
  return m ? m[1] : null;
})()`);
check('撤销后回到删除前的状态', afterUndo === beforeDel, `${afterDel} → ${afterUndo}（应为 ${beforeDel}）`);

// 再撤销 → 撤销栈空了
// （切规则时历史会清空——每条规则各记各的撤销历史，这是故意的）
await clickText('↶ 撤销');
await sleep(1200);
const afterUndo2 = await evaluate(`(() => {
  const m = document.body.innerText.match(/管住 (\\d+) 天/);
  return m ? m[1] : null;
})()`);
check('撤到底就停住', afterUndo2 === afterUndo, `${afterUndo} → ${afterUndo2}`);

const s4 = await state();
check('没得撤了，按钮变灰', s4.undoDisabled === true);

// ── 5. 深度 2 的嵌套（nth > group > 条件）──
// 这里是旧 bug 的重灾区：局部 form 配全局路径，深度 1 碰巧能work，深度 2 全错
await clickText('公司额外上班日');
await sleep(1500);

// 这条规则在 60 天内本来就该是 0 天
// （1/2 撞元旦、2/6 撞春节，下一个 3/6 超出 60 天窗口）
// 所以不能看天数，要看**预览文字**有没有跟着变
const previewOf = `(() => {
  const t = document.body.innerText;
  const i = t.indexOf('这条规则是');
  return i >= 0 ? t.slice(i, i + 120) : null;
})()`;

const nestedBefore = await evaluate(previewOf);
await clickText('日');   // 嵌套里的星期 chip
await sleep(1500);
const nestedAfter = await evaluate(previewOf);
check(
  '深度 2 的嵌套里点 chip 有效（预览变了）',
  nestedBefore !== nestedAfter,
  `「${String(nestedBefore).replace(/\s+/g, ' ').slice(0, 34)}」→「${String(nestedAfter).replace(/\s+/g, ' ').slice(0, 34)}」`,
);

const nestedStructure = await evaluate(`document.body.innerText.includes('每月第几个')`);
check('深度 2 的结构没被改坏（卡片标题还在）', nestedStructure === true);

// 撤销回去
await clickText('↶ 撤销');
await sleep(1200);
const nestedUndo = await evaluate(previewOf);
check(
  '深度 2 也能撤销',
  nestedUndo === nestedBefore,
  `「${String(nestedUndo).replace(/\s+/g, ' ').slice(0, 34)}」`,
);

// ── 6. 新建规则 ──
const hasNew = await evaluate(`document.body.innerText.includes('+ 新建')`);
check('有「+ 新建规则」入口', hasNew);

const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${failed === 0 ? '✅ 全部通过' : `❌ ${failed} 项没过`}`);
ws.close();
edge.kill();
process.exit(failed === 0 ? 0 : 1);
