#!/usr/bin/env bash
# Hex64 bash/zsh 自动补全安装脚本
#
# 用法:
#   ./completions/install.sh          # 自动检测 bash/zsh
#   ./completions/install.sh bash
#   ./completions/install.sh zsh
#   ./completions/install.sh --force  # 强制重新安装
#
# 卸载: ./completions/install.sh --uninstall

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FORCE=0
UNINSTALL=0

for arg in "$@"; do
    case "$arg" in
        --force) FORCE=1 ;;
        --uninstall) UNINSTALL=1 ;;
    esac
done

if [[ $# -eq 0 ]]; then
    if [[ -n "${ZSH_VERSION:-}" ]]; then
        SHELL_TYPE=zsh
    elif [[ -n "${BASH_VERSION:-}" ]]; then
        SHELL_TYPE=bash
    elif [[ -x /usr/bin/zsh ]]; then
        SHELL_TYPE=zsh
    elif [[ -x /bin/bash ]]; then
        SHELL_TYPE=bash
    else
        echo "Error: 无法检测 shell，请指定: $0 bash 或 $0 zsh" >&2
        exit 1
    fi
else
    SHELL_TYPE="$1"
fi

case "$SHELL_TYPE" in
    bash)
        SOURCE_FILE="$SCRIPT_DIR/hex64.bash"
        RC_FILE="${HOME}/.bashrc"
        LINE="[ -f \"$SOURCE_FILE\" ] && source \"$SOURCE_FILE\"  # Hex64 autocomplete"
        ;;
    zsh)
        SOURCE_FILE="$SCRIPT_DIR/hex64.zsh"
        RC_FILE="${HOME}/.zshrc"
        LINE="[ -f \"$SOURCE_FILE\" ] && source \"$SOURCE_FILE\"  # Hex64 autocomplete"
        ;;
    *)
        echo "Error: 未知 shell: $SHELL_TYPE (支持 bash/zsh)" >&2
        exit 1
        ;;
esac

if [[ ! -f "$SOURCE_FILE" ]]; then
    echo "Error: 补全脚本不存在: $SOURCE_FILE" >&2
    exit 1
fi

# 卸载
if [[ $UNINSTALL -eq 1 ]]; then
    if [[ -f "$RC_FILE" ]]; then
        sed -i '/# Hex64 autocomplete/d' "$RC_FILE"
        echo "已从 $RC_FILE 移除 Hex64 补全。"
    fi
    exit 0
fi

# 安装
if [[ -f "$RC_FILE" ]] && grep -q "Hex64 autocomplete" "$RC_FILE" 2>/dev/null; then
    if [[ $FORCE -eq 1 ]]; then
        sed -i '/# Hex64 autocomplete/d' "$RC_FILE"
        echo "$LINE" >> "$RC_FILE"
        echo "已强制重新安装到 $RC_FILE"
    else
        echo "Hex64 补全已存在于 $RC_FILE"
        echo "  若要重新安装: $0 --force"
    fi
else
    mkdir -p "$(dirname "$RC_FILE")"
    echo "$LINE" >> "$RC_FILE"
    echo "已安装 Hex64 补全到 $RC_FILE"
fi

echo ""
echo "重新打开终端或执行: source $RC_FILE"
echo "然后输入: hex64 <TAB>"
echo ""
echo "提示: 确保已安装 hex64 命令（npm i -g 或 npx）"
