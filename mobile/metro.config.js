/**
 * Metro 配置。
 *
 * 手机端要 import 仓库里的引擎（../../src/core/…），
 * Metro 默认只看自己的目录——所以要：
 *   · watchFolders 加上父目录（让它监视得到）
 *   · extraNodeModules 把 react/react-native 指到 mobile 自己的 node_modules
 *     （否则会加载两份 React，hooks 直接报错）
 */

const fs = require('node:fs');
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];

config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

config.resolver.extraNodeModules = {
  react: path.resolve(projectRoot, 'node_modules/react'),
  'react-native': path.resolve(projectRoot, 'node_modules/react-native'),
};

// ── Windows 上的一个坑：Metro 会 watch 一个刚被删掉的临时目录 ──
//
// 现象：在 mobile/ 下写任何文件，Metro 都可能崩：
//   Error: ENOENT: no such file or directory, watch
//   '...\src\components\.RuleEditor.tsx.8700.<uuid>.tmpdir'
//
// 根因：metro-file-map 的 NodeWatcher._watchdir() 里
//   const watcher = fs.watch(dir, {...});        ← 同步抛 ENOENT
// 它虽然有 isIgnorableFileError()，但那是给**异步 'error' 事件**用的，
// 同步抛出的异常根本走不到那儿 —— 于是整个 dev server 挂掉。
//
// 修法：包一层 fs.watch，遇到 ENOENT 就返回一个空 watcher。
// （ENOENT 的含义就是「那个目录没了」，本来就不该致命。）
const originalWatch = fs.watch;
fs.watch = function patchedWatch(target, options, listener) {
  try {
    return originalWatch.call(this, target, options, listener);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      // 返回一个什么都不做的 watcher —— 只被 .on('error') 和 .close() 用到
      const noop = () => {};
      return { on: noop, once: noop, off: noop, removeListener: noop, close: noop, ref: noop, unref: noop };
    }
    throw err;
  }
};

module.exports = config;
