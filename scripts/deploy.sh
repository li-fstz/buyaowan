#!/bin/sh
# 一键构建 + 部署「不药完」
#
#   ./scripts/deploy.sh          构建并安装 byw 命令
#   ./scripts/deploy.sh --seed   顺带写入示例数据
#
# 装到 ~/.local/bin（该目录已在 PATH 里，且不需要 root）

set -e

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BIN_DIR="${HOME}/.local/bin"
BIN_PATH="${BIN_DIR}/byw"

echo "▸ 项目目录：${PROJECT_DIR}"

if [ ! -d "${PROJECT_DIR}/node_modules" ]; then
  echo "▸ 安装依赖…"
  (cd "${PROJECT_DIR}" && npm install --no-audit --no-fund)
fi

echo "▸ 编译…"
(cd "${PROJECT_DIR}" && npm run build)

echo "▸ 安装命令到 ${BIN_PATH}"
mkdir -p "${BIN_DIR}"
cat > "${BIN_PATH}" <<EOF
#!/bin/sh
# 不药完 CLI 启动器（由 scripts/deploy.sh 生成）
exec node "${PROJECT_DIR}/dist/cli.js" "\$@"
EOF
chmod +x "${BIN_PATH}"

echo "▸ 数据文件：${HOME}/.config/bu-yao-wan/data.json"

if [ "$1" = "--seed" ]; then
  echo "▸ 写入示例数据…"
  byw rules add 法定假日 "2027-01-31 ~ 2027-02-15" >/dev/null
  byw rules add 调休上班日 "(nth 1 month 周六)" >/dev/null
  byw rules add 公司工作日 "(| 基础工作日 调休上班日)" >/dev/null
  byw events add "法定假日" --blacklist --title "过年不能买药" >/dev/null
  byw events add "(weekday 6 0)" --whitelist --title "周末买药日" >/dev/null
  byw events add "2026-12-12 ~ 2026-12-13" --blacklist --title "下周末出门" >/dev/null
  byw meds add --name "二甲双胍缓释片" --spec "0.5g" \
    --pills-per-box 30 --dose-per-day 2 --boxes 1 --loose-pills 17 --price 28.5 >/dev/null
  echo "  已写入示例数据"
fi

echo "✓ 完成。试试： byw plan"
