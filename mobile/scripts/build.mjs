/**
 * 打包：出���可安装的产物。
 *
 * 用法：node scripts/build.mjs ios|android
 *
 * ⚠️ 为什么这个脚本存在（Windows 上的坑）：
 *   expo export 最后一步要调 hermesc 把 JS 编译成 Hermes 字节码，
 *   hermesc 会把中间文件写进系统临时目录（C:\Users\...\AppData\Local\Temp）。
 *   在某些环境里那个目录写不了，hermesc 就 exit code 6（permission denied），
 *   报出来却像是「打包失败」，很容易误判成代码问题。
 *
 *   实测：把 TMPDIR / TEMP / TMP 指到工程内的目录，就好了。
 *   所以这个脚本统一处理掉，不用每次手动设环境变量。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const platform = process.argv[2] ?? 'ios';
if (!['ios', 'android'].includes(platform)) {
  console.error('用法：node scripts/build.mjs ios|android');
  process.exit(1);
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = path.join(projectRoot, '.tmpbundle');
const outDir = path.join(projectRoot, `expo-out-${platform}`);

if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });

console.log(`打包平台：${platform}`);
console.log(`临时目录：${tmpDir}`);
console.log(`产物目录：${outDir}\n`);

// 直接用 node 跑 expo 的 CLI——不要用 npx：
//   Windows 上 npx 是 npx.cmd，spawnSync 找不到它；
//   而且工程路径里有空格（"My Document"），shell 模式会拆错参数。
const expoCli = path.join(projectRoot, 'node_modules', 'expo', 'bin', 'cli');

const result = spawnSync(
  process.execPath,
  [expoCli, 'export', '--platform', platform, '--output-dir', outDir],
  {
    cwd: projectRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      TMPDIR: tmpDir,
      TEMP: tmpDir,
      TMP: tmpDir,
    },
  },
);

if (result.status !== 0) {
  console.error(`\n打包失败（退出码 ${result.status}）`);
  console.error('如果错误里提到 hermesc / permission denied / exit code 6，');
  console.error('多半是临时目录权限问题——这个脚本已经处理过了，');
  console.error('请检查 .tmpbundle 目录是否可写。');
  process.exit(result.status ?? 1);
}

console.log(`\n✅ 打包完成：${outDir}`);
console.log('接下来：');
console.log('  · iOS     —— 用 Xcode 打开 ios/ 目录（需要 macOS）');
console.log('  · Android —— 用 Android Studio 打开 android/ 目录');
console.log('  · 或者直接用 Expo Go 扫码跑开发版（不用打包）');
