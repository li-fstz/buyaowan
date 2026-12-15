/**
 * 打包验证：确认引擎代码真的进了手机端包。
 *
 * Hermes 字节码存字符串的编码不对，grep 不到——
 * 所以这里用 Metro 的 bundler API 出一个**纯 JS** 包再查。
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Metro = require('metro');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = path.resolve(projectRoot, '..');
const tmpDir = path.join(projectRoot, '.tmpbundle');
const outFile = path.join(tmpDir, 'bundle.js');

// 临时目录指到工程内——系统临时目录在某些环境里写不了
// （hermesc 就是这么挂的，见 build.mjs 的注释）
mkdirSync(tmpDir, { recursive: true });
process.env.TMPDIR = tmpDir;
process.env.TEMP = tmpDir;
process.env.TMP = tmpDir;

const config = await Metro.loadConfig({ config: path.join(projectRoot, 'metro.config.js') });
config.resolver.sourceExts.push('ts', 'tsx');

console.log('开始打包…');
const { code } = await Metro.runBuild(config, {
  entry: path.join(projectRoot, 'node_modules', 'expo', 'AppEntry.js'),
  platform: 'ios',
  dev: true,
  minify: false,
  out: outFile,
});

const checks = [
  ['引擎原语 week-index', 'week-index'],
  ['引擎原语 day-offset-in-month', 'day-offset-in-month'],
  ['引擎的人话文案', '每月第'],
  ['引擎的意图表', 'every-other-week'],
  ['手机端控件', '加一个条件'],
  ['手机端主题色', '#0a84ff'],
  ['结构编辑', '至少要留一个'],
];

console.log(`\n包大小：${(code.length / 1024).toFixed(0)} KB`);
console.log('\n检查包里的内容：');
let missing = 0;
for (const [what, needle] of checks) {
  const found = code.includes(needle);
  if (!found) missing += 1;
  console.log(`  ${found ? '✅' : '❌'} ${what}`);
}

console.log(missing === 0 ? '\n全部都在包里 ✅' : `\n${missing} 项没找到 ❌`);
process.exit(missing === 0 ? 0 : 1);
