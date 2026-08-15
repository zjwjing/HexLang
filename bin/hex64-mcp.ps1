$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $PSCommandPath
$rootDir = Split-Path -Parent $scriptDir
node "$rootDir\bin\mcp-server.mjs"
if (-not $?) { exit 1 }
