#compdef hex64
# Hex64 zsh 自动补全
#
# 安装方式（任选其一）：
#   1. 复制到 ~/.zsh/completions/ (需要 fpath+=~/.zsh/completions; compinit)
#   2. source completions/hex64.zsh
#   3. 使用 oh-my-zsh: cp completions/hex64.zsh ${ZSH_CUSTOM:-~/.oh-my-zsh/custom}/plugins/hex64/_hex64

_hex64() {
    local -a commands flags ops pinyin
    commands=(
        'encode:编码文本为卦象'
        'lookup:按索引查询卦象 (0-63)'
        'operate:易经运算 (cuo/zong/bian/AND/OR/XOR/hu)'
        'list:列出所有64卦'
        'grid:显示8x8方图'
        'compile:多语言编译'
        'compare:比较两个输入'
        'count:显示统计信息'
        'search:按名称/标签搜索卦象'
        'help:显示帮助'
        'clear:清屏'
        'exit:退出REPL'
    )
    flags=(
        '--op[指定运算]'
        '--json[JSON输出]'
        '--lookup[按索引查询]'
        '--list[列出所有卦]'
        '--grid[8x8方图]'
        '--server[启动API服务器]'
        '--repl[交互模式]'
        '--port[服务器端口]'
        '--help[帮助]'
        '-h[帮助]'
    )
    ops=(cuo zong bian AND OR XOR hu)
    pinyin=(qian kun zhen xun kan li gen dui tun meng xu song shi bi xiao chu lv tai pi tong ren da you qian yu sui gu lin guan shi ke bo fu wu wang da xu yi da guo kan li xian heng dun da zhuang jin ming yi jia ren kui jian jie sun yi gou cui sheng kun jing ge ding zhen gen jian gui mei feng lv xun dui huan jie zhong fu xiao guo ji ji wei ji)

    if (( CURRENT == 2 )); then
        _describe -t commands 'command' commands
        _describe -t options 'option' flags
        return
    fi

    # 处理 flag 值
    case $words[2] in
        --op)
            _describe -t ops 'operation' ops
            return
            ;;
        --lookup)
            compadd {0..63}
            return
            ;;
        --port)
            compadd 3000 3456 4000 5000 8000 8080
            return
            ;;
    esac

    # 子命令参数
    case $words[2] in
        encode|compile|search)
            _describe -t pinyin 'hexagram' pinyin
            ;;
        lookup)
            compadd {0..63}
            ;;
        operate)
            if (( CURRENT == 3 )); then
                _describe -t ops 'operation' ops
            else
                _describe -t pinyin 'hexagram' pinyin
            fi
            ;;
        help)
            _describe -t commands 'command' commands
            ;;
    esac
}

_hex64 "$@"
