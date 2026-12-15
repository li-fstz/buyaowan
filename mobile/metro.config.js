/**
 * Metro 配置。
 *
 * 手机端要 import 仓库里的引擎（../../src/core/…），
 * Metro 默认只看自己的目录——所以要：
 *   · watchFolders 加上父目录（让它监视得到）
 *   · extraNodeModules 把 react/react-native 指到 mobile 自己的 node_modules
 *     （否则会加载两份 React，hooks 直接报错）
 */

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

module.exports = config;
