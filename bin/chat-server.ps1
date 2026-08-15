$scriptDir = Split-Path -Parent $PSCommandPath
$rootDir = Split-Path -Parent $scriptDir
$envFile = "$rootDir\.env"

if (Test-Path -LiteralPath $envFile) {
  Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([^#=]+?)\s*=\s*(.*?)\s*$') {
      $k = $matches[1].Trim(); $v = $matches[2].Trim()
      if (-not [Environment]::GetEnvironmentVariable($k, 'Process')) {
        [Environment]::SetEnvironmentVariable($k, $v, 'Process')
      }
    }
  }
}

node "$rootDir\bin\chat-server.mjs"
