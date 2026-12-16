# 不药完 · 手机端（原型）

> 这一版只做一件事：**规则的可视化编辑**。
> 库存、计划、通知都还没接。

## 快速开始

```bash
cd mobile
npm install          # 第一次要装 expo + react-native（约 3 分钟）
npm start            # 起 Metro，终端会显示二维码
```

然后：

| 你有 | 怎么做 |
|---|---|
| **想先在电脑上看看** | `npm run web` → 浏览器打开 http://localhost:8081 |
| **安卓手机** | 装 [Expo Go](https://play.google.com/store/apps/details?id=host.exp.exponent)，扫码即可 |
| **iPhone** | 装 Expo Go，扫码（同 Wi-Fi 下） |
| **模拟器** | `npm run run:android` / `npm run run:ios`（要 Android Studio / Xcode） |

> `npm start` 不需要打包，改代码即时热更新——**日常测试用这个**。
> `npm run web` 用 react-native-web 把 RN 组件映射到 DOM，
> **在浏览器里就能看布局**（本项目的布局 bug 就是这么找出来的）。

---

## 三条测试路径

### 1. 日常开发（最快）

```bash
npm start
```

改 `src/components/*.tsx` 里的代码，手机上立刻刷新。

### 2. 在浏览器里看（不用手机）

```bash
npm run web
```

浏览器打开 http://localhost:8081。

想截某个界面的图，或者量布局有没有溢出，用这两个脚本：

```bash
node scripts/shot.mjs http://localhost:8081/ out.png 430 932
node scripts/measure-layout.mjs http://localhost:8081/ 430 932
```

- `shot.mjs` —— 按手机视口截图（**用 CDP 的移动端模拟**，
  不是 `--window-size`——那个的布局视口跟真机不一样，会误判）
- `measure-layout.mjs` —— 找出比视口宽的元素（横向溢出会导致内容被截断）

两个脚本都用 Edge/Chrome 的 DevTools 协议，不需要额外装 puppeteer。

### 3. 验证「能不能打包」（CI / 提交前）

```bash
npm run verify:bundle     # 出纯 JS 包，检查引擎代码在里面
npm run build:ios         # 出 iOS 的 Hermes 字节码
npm run build:android     # 出 Android 的
```

> **`build:*` 出的是 JS bundle，不是可安装的 App。**
> 要真正能装的 .ipa / .apk，看第 4 条。

### 4. 出可安装的 App

```bash
npm run prebuild          # 生成 android/ 和 ios/ 原生工程（首次）
npm run run:android       # 编译 + 装到模拟器/手机
npm run run:ios           # 同上（需要 macOS）
```

或者用云端构建（需要 Expo 账号）：

```bash
npx eas build --platform android --profile preview
```

---

## Windows 上的三个坑（已处理）

### 坑 1：hermesc 写临时目录被拒

`expo export` 最后要调 `hermesc` 编译字节码，它会把中间文件写进系统临时目录。
在某些环境里那个目录写不了，`hermesc` 就 **exit code 6（permission denied）**——
报出来却像「打包失败」，很容易误判成代码问题。

**已处理**：`scripts/build.mjs` 把 `TMPDIR` / `TEMP` / `TMP` 指到工程内的
`.tmpbundle/`，不用手动设环境变量。

### 坑 2：`npx` 在 spawn 里找不到

Windows 上 `npx` 是 `npx.cmd`，`spawnSync('npx', …)` 会失败（退出码 `null`）；
而且工程路径里有空格（`My Document`），用 `shell: true` 会拆错参数。

**已处理**：`scripts/build.mjs` 直接 `node node_modules/expo/bin/cli` 调 expo。

### 坑 3：写任何文件都会让 dev server 崩掉 ⚠️

这是最烦的一个：

```
Error: ENOENT: no such file or directory, watch
'...\src\components\.RuleEditor.tsx.8700.<uuid>.tmpdir'
```

**根因**：metro-file-map 的 `NodeWatcher._watchdir()` 里
`fs.watch(dir, {...})` **同步抛 ENOENT**（它 watch 的是 Metro 自己刚建、
又刚删掉的临时目录）。metro 虽然有 `isIgnorableFileError()`，
但那是给**异步 'error' 事件**用的——同步抛出的异常走不到那儿，
于是整个 dev server 挂掉。

**已处理**：`metro.config.js` 里包了一层 `fs.watch`，
遇到 ENOENT 就返回一个空 watcher（ENOENT 的意思就是「那个目录没了」，
本来就不该致命）。实测连写 20 个文件都不再崩。

> **验证方法**：起服务 → 在 `src/components/`、`scripts/`、`src/` 下各写几个
> 文件 → 看服务还在不在 → 再请求一次 bundle 看能不能出包。

---

## 目录结构

```
mobile/
  App.tsx                     规则编辑页
  src/
    components/
      RuleEditor.tsx          FormNode 树 → 嵌套卡片
      ChipGroup.tsx           多选（星期 / 几号 / 月份）
      BottomSheet.tsx         底部选择面板
    theme.ts                  尺寸与颜色（44pt 触摸目标写死在常量里）
  scripts/
    build.mjs                 打包（处理了上面的坑 1、2）
    verify-bundle.mjs         验证引擎代码进了包
    shot.mjs                  按手机视口截图
    measure-layout.mjs        找出横向溢出的元素
    inspect-node.mjs          量某个具体节点的盒子
  metro.config.js             跨目录 import 引擎
```

## 引擎从哪来

手机端直接 import 仓库里的引擎（`../src/core/*.ts`），**不复制一份**。

`metro.config.js` 做了两件事：
- `watchFolders` 加上父目录（让 Metro 监视得到）
- `extraNodeModules` 把 react/react-native 指到 `mobile/node_modules`
  （否则会加载两份 React，hooks 直接报错）

---

## 还没验证的（必须真机）

终端原型验不了的五件事，只能在手机上试：

| 事项 | 怎么验 |
|---|---|
| **触摸目标够不够大** | 点 chip、点 × 删除，看会不会误触 |
| **软键盘能不能输 S-表达式** | 打开 raw 降级那一栏，试着手打 `(weekday 6)` |
| **卡片套卡片的滚动** | 打开「公司额外上班日」（2 层卡片），看滚起来顺不顺 |
| **新手能不能看懂** | 让没用过的人自己配「每周六买药」 |
| **原生日期选择器的手感** | 改日期区间，看滚轮好不好用 |

---

## 相关文档

| 文档 | 讲什么 |
|---|---|
| `docs/文法可视化分析.md` | 为什么按「意图」设计而不是按「原语」 |
| `docs/手机端控件映射.md` | 每种控件对应哪个 RN 组件、交互成本、风险 |
| `docs/引擎形态分析.md` | 引擎的函数式程度、要不要用 monad |

## 引擎侧的东西（主仓库）

| 文件 | 讲什么 |
|---|---|
| `src/core/describe.ts` | 意图识别 + 人话描述 |
| `src/core/form.ts` | 控件树（AST ↔ 表单） |
| `src/core/form-edit.ts` | 结构编辑（加/删/移/换类型） |
| `src/tui/RuleForm.tsx` | 终端版同一个表单 |
