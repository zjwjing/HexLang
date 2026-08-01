# Hex64 PowerShell 自动补全
#
# 安装方式（任选其一）：
#   1. 手动： . .\completions\hex64.ps1
#   2. 永久： Add-Content $PROFILE ". $PWD\completions\hex64.ps1"
#   3. 自动化： .\completions\install.ps1
#
# 提供 Tab 键补全：hex64 <TAB>
# 还提供 -<TAB> 快速过滤（PowerShell 5.1+ 原生支持）

$script:hex64Commands = @(
    'encode', 'lookup', 'operate', 'list', 'grid', 'compile',
    'compare', 'count', 'search', 'help', 'clear', 'exit', 'quit'
)

$script:hex64Flags = @(
    '--op', '--json', '--lookup', '--list', '--grid',
    '--server', '--repl', '--port', '--help', '-h'
)

$script:hex64Ops = @('cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu')

$script:hex64Pinyin = @(
    'qian', 'kun', 'zhen', 'xun', 'kan', 'li', 'gen', 'dui',
    'tun', 'meng', 'xu', 'song', 'shi', 'bi', 'xiao_chu', 'lv',
    'tai', 'pi', 'tong_ren', 'da_you', 'qian_yu', 'sui', 'gu',
    'lin', 'guan', 'shi_ke', 'bo', 'fu', 'wu_wang', 'da_xu', 'yi',
    'da_guo', 'kan', 'li', 'xian', 'heng', 'dun', 'da_zhuang',
    'jin', 'ming_yi', 'jia_ren', 'kui', 'jian', 'jie', 'sun', 'yi',
    'gou', 'cui', 'sheng', 'kun', 'jing', 'ge', 'ding', 'zhen', 'gen',
    'jian', 'gui_mei', 'feng', 'lv', 'xun', 'dui', 'huan', 'jie',
    'zhong_fu', 'xiao_guo', 'ji_ji', 'wei_ji'
)

function script:Hex64Completion {
    param(
        [string]$wordToComplete,
        [string]$commandAst,
        [int]$cursorPosition
    )

    $tokenized = $commandAst -split ' '
    $tokens = @($tokenized | Where-Object { $_ -ne '' })
    $tokenCount = $tokens.Count

    # 只有 binary 或 binary + 部分命令词 → 补全命令和 flags
    if ($tokenCount -le 2) {
        return @(
            $script:hex64Commands | Where-Object { $_ -like "$wordToComplete*" }
            $script:hex64Flags | Where-Object { $_ -like "$wordToComplete*" }
        )
    }

    # 检查前一个 token 是否是带值的 flag
    $prevToken = $tokens[-2]
    switch ($prevToken) {
        '--op' {
            return $script:hex64Ops | Where-Object { $_ -like "$wordToComplete*" }
        }
        '--lookup' {
            return 0..63 | ForEach-Object { "$_" } | Where-Object { $_ -like "$wordToComplete*" }
        }
        '--port' {
            return @('3000', '3456', '4000', '5000', '8000', '8080') | Where-Object { $_ -like "$wordToComplete*" }
        }
    }

    # 找到子命令（跳过 flags）
    $command = $null
    for ($i = 1; $i -lt $tokenCount; $i++) {
        if ($tokens[$i] -in $script:hex64Commands) {
            $command = $tokens[$i]
            break
        }
    }

    # 未找到子命令 → 仍在补全 flags
    if (-not $command) {
        return @(
            $script:hex64Commands | Where-Object { $_ -like "$wordToComplete*" }
            $script:hex64Flags | Where-Object { $_ -like "$wordToComplete*" }
        )
    }

    # 子命令上下文
    switch ($command) {
        'encode' { return $script:hex64Pinyin | Where-Object { $_ -like "$wordToComplete*" } }
        'lookup' { return 0..63 | ForEach-Object { "$_" } | Where-Object { $_ -like "$wordToComplete*" } }
        'compile' { return $script:hex64Pinyin | Where-Object { $_ -like "$wordToComplete*" } }
        'search' { return $script:hex64Pinyin | Where-Object { $_ -like "$wordToComplete*" } }
        'operate' {
            # op 位置的下一个是文本
            $opPosition = $tokens.IndexOf('operate') + 1
            if (($tokenCount - 1) -le $opPosition) {
                return $script:hex64Ops | Where-Object { $_ -like "$wordToComplete*" }
            } else {
                return $script:hex64Pinyin | Where-Object { $_ -like "$wordToComplete*" }
            }
        }
        'help' { return $script:hex64Commands | Where-Object { $_ -like "$wordToComplete*" } }
        'compare' { return $script:hex64Pinyin | Where-Object { $_ -like "$wordToComplete*" } }
    }

    # 默认：无匹配
    return $null
}

# 注册补全（支持多版本 PowerShell）
if (Get-Command Register-ArgumentCompleter -ErrorAction SilentlyContinue) {
    Register-ArgumentCompleter -CommandName 'hex64' -ScriptBlock {
        param($commandName, $parameterName, $wordToComplete, $commandAst, $fakeBoundParameters)
        return script:Hex64Completion -wordToComplete $wordToComplete -commandAst $commandAst
    }

    # 也注册 `node bin/hex64.js` 形式
    Register-ArgumentCompleter -CommandName 'node' -ScriptBlock {
        param($commandName, $parameterName, $wordToComplete, $commandAst, $fakeBoundParameters)
        if ($commandAst -like '*hex64*') {
            return script:Hex64Completion -wordToComplete $wordToComplete -commandAst $commandAst
        }
        return $null
    }
}

Write-Host "Hex64 自动补全已加载。输入 hex64 <TAB> 试试！" -ForegroundColor DarkGray
