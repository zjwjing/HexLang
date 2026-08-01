# Hex64 PowerShell 补全安装脚本
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\completions\install.ps1
#
# 将补全脚本加载到用户 $PROFILE

$ErrorActionPreference = 'Stop'

$profileDir = Split-Path -Parent $PROFILE
if (-not (Test-Path -LiteralPath $profileDir)) {
    New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
    Write-Host "Created PowerShell profile directory: $profileDir" -ForegroundColor Yellow
}

# 检查是否已安装
$profileContent = if (Test-Path -LiteralPath $PROFILE) { Get-Content -Raw -LiteralPath $PROFILE } else { '' }

$completionScript = Join-Path (Split-Path -Parent $PSScriptRoot) 'completions\hex64.ps1'

if ($profileContent -match 'hex64\.ps1') {
    Write-Host "Hex64 补全已在 \$PROFILE 中。" -ForegroundColor Yellow
    Write-Host "  运行: $completionScript 重新加载"
    exit 0
}

# 添加到 profile
$profileLine = ". `"$completionScript`"  # Hex64 自动补全"
$existing = if ($profileContent) { "$profileContent`r`n" } else { '' }
Set-Content -LiteralPath $PROFILE -Value "$existing$profileLine" -Encoding UTF8

Write-Host "已安装 Hex64 补全到: $PROFILE" -ForegroundColor Green
Write-Host ""
Write-Host "重新打开 PowerShell 或运行以下命令立即生效:" -ForegroundColor Cyan
Write-Host "  . $PROFILE" -ForegroundColor Cyan
Write-Host "  hex64 <TAB>" -ForegroundColor Cyan
