# Training monitor for 5000-step run
Write-Host "`n=== Training Progress ===" -ForegroundColor Cyan

$adapterDir = "adapters/hex64-qwen3-8b-5000steps"

if (Test-Path $adapterDir) {
    # Check checkpoints
    $checkpoints = Get-ChildItem -Path $adapterDir -Directory -Filter "checkpoint-*" | Sort-Object Name
    if ($checkpoints) {
        $latest = $checkpoints[-1]
        Write-Host "`nLatest checkpoint: $($latest.Name)" -ForegroundColor Green
        
        $stateFile = Join-Path $latest.FullName "trainer_state.json"
        if (Test-Path $stateFile) {
            $state = Get-Content $stateFile -Raw | ConvertFrom-Json
            $lastLog = $state.log_history[-1]
            
            Write-Host "Step: $($state.global_step)/$($state.max_steps)" -ForegroundColor Yellow
            Write-Host "Loss: $([math]::Round($lastLog.loss, 4))" -ForegroundColor Yellow
            Write-Host "Accuracy: $([math]::Round($lastLog.mean_token_accuracy * 100, 2))%" -ForegroundColor Yellow
            Write-Host "Epoch: $([math]::Round($state.epoch, 4))" -ForegroundColor Yellow
            
            $progress = [math]::Round($state.global_step / $state.max_steps * 100, 1)
            $remaining = $state.max_steps - $state.global_step
            $etaHours = [math]::Round($remaining * 6.08 / 3600, 1)
            Write-Host "`nProgress: $progress% ($($state.global_step)/$($state.max_steps))" -ForegroundColor Cyan
            Write-Host "ETA: ~$etaHours hours" -ForegroundColor Cyan
        }
    } else {
        Write-Host "`nNo checkpoints yet (model loading...)" -ForegroundColor Yellow
    }
} else {
    Write-Host "`nAdapter directory not found" -ForegroundColor Red
}

# Check process
$proc = Get-Process -Name python -ErrorAction SilentlyContinue | Where-Object { $_.WorkingSet64 -gt 1GB } | Select-Object -First 1
if ($proc) {
    Write-Host "`nPython process: Running (PID: $($proc.Id))" -ForegroundColor Green
    Write-Host "Memory: $([math]::Round($proc.WorkingSet64/1GB, 1)) GB" -ForegroundColor Green
} else {
    Write-Host "`nPython process: Not found" -ForegroundColor Red
}
