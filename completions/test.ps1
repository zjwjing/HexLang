$ErrorActionPreference = 'Stop'
. ./completions/hex64.ps1

$passed = 0
$failed = 0

function Test-Completion {
    param([string]$Name, [string]$Word, [string]$Ast, [string[]]$Expected)

    $r = script:Hex64Completion -wordToComplete $Word -commandAst $Ast
    $result = @($r)
    $match = $true

    if ($Expected.Count -gt 0) {
        foreach ($e in $Expected) {
            if ($e -notin $result) { $match = $false; break }
        }
    }

    if ($match) {
        Write-Host "  OK: $Name => $($result -join ', ')" -ForegroundColor Green
        $script:passed++
    } else {
        Write-Host "  FAIL: $Name => got [$($result -join ', ')], expected [$($Expected -join ', ')]" -ForegroundColor Red
        $script:failed++
    }
}

Write-Host "Hex64 completion tests:"
Test-Completion "encode prefix" "en" "hex64 en" @("encode")
Test-Completion "op flag" "--o" "hex64 --o" @("--op")
Test-Completion "no input returns all" "" "hex64 " @("encode", "--op", "lookup")
Test-Completion "operate op" "c" "hex64 operate c" @("cuo")
Test-Completion "operate text" "q" "hex64 operate cuo q" @("qian")
Test-Completion "lookup range" "5" "hex64 --lookup 5" @("5")
Test-Completion "server flag" "--se" "hex64 --se" @("--server")
Test-Completion "search pinyin" "q" "hex64 search q" @("qian")
Test-Completion "help command" "o" "hex64 help o" @("operate")
Test-Completion "compile pinyin" "kun" "hex64 compile kun" @("kun")

Write-Host ""
Write-Host "Results: $passed passed, $failed failed" -ForegroundColor Cyan
if ($failed -gt 0) { exit 1 }
exit 0
