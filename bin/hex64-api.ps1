param(
  [int]$Port = 3456
)

$env:PORT = $Port
Write-Host "Starting Hex64 API server on port $Port ..." -ForegroundColor Green
node "$PSScriptRoot\..\examples\api-server.js"
