# Hex64 bash 自动补全
#
# 安装方式（任选其一）：
#   source completions/hex64.bash
#   cp completions/hex64.bash ~/.bash_completion.d/  (Debian/Ubuntu)
#
# 依赖：bash-completion 包（Debian/Ubuntu: apt install bash-completion）

_hex64() {
    local cur prev words cword
    _init_completion 2>/dev/null || {
        cur="${COMP_WORDS[COMP_CWORD]}"
        prev="${COMP_WORDS[COMP_CWORD-1]}"
    }

    local COMMANDS="encode lookup operate list grid compile compare count search help clear exit quit"
    local FLAGS="--op --json --lookup --list --grid --server --repl --port --help -h"
    local OPS="cuo zong bian AND OR XOR hu"
    local HEXAGRAMS="qian kun zhen xun kan li gen dui taiji yijing bagua hex64 hello world"

    # 补全十六卦名/拼音（作为文本输入时）
    local PINYIN="qian kun zhen xun kan li gen dui tun meng xu song shi bi xiao chu lv tai pi tong ren da you qian yu sui gu lin guan shi ke bo fu wu wang da xu yi da guo kan li xian heng dun da zhuang jin ming yi jia ren kui jian jie sun yi gou cui sheng kun jing ge ding zhen gen jian gui mei feng lv xun dui huan jie zhong fu xiao guo ji ji wei ji"

    if [[ ${COMP_CWORD} -eq 1 ]]; then
        # 第一参数：子命令或 flags
        COMPREPLY=( $(compgen -W "${COMMANDS} ${FLAGS}" -- "$cur") )
        return 0
    fi

    # 处理 flag 值
    case "$prev" in
        --op)
            COMPREPLY=( $(compgen -W "${OPS}" -- "$cur") )
            return 0
            ;;
        --lookup)
            COMPREPLY=( $(compgen -W "{0..63}" -- "$cur") )
            return 0
            ;;
        --port)
            COMPREPLY=( $(compgen -W "3000 3456 4000 5000 8000 8080" -- "$cur") )
            return 0
            ;;
    esac

    # 子命令的子参数
    local sub="${COMP_WORDS[1]}"
    case "$sub" in
        encode|compile)
            COMPREPLY=( $(compgen -W "${PINYIN} ${HEXAGRAMS}" -- "$cur") )
            ;;
        lookup)
            COMPREPLY=( $(compgen -W "{0..63}" -- "$cur") )
            ;;
        operate)
            # 第二个参数是 op，后面是输入文本
            if [[ ${COMP_CWORD} -eq 2 ]]; then
                COMPREPLY=( $(compgen -W "${OPS}" -- "$cur") )
            else
                COMPREPLY=( $(compgen -W "${PINYIN}" -- "$cur") )
            fi
            ;;
        search)
            COMPREPLY=( $(compgen -W "${PINYIN}" -- "$cur") )
            ;;
        help)
            COMPREPLY=( $(compgen -W "${COMMANDS}" -- "$cur") )
            ;;
    esac

    return 0
}

complete -F _hex64 hex64
complete -F _hex64 "node bin/hex64.js"
complete -F _hex64 npx-hex64
