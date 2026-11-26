$ErrorActionPreference = 'Stop'
$stateFile = Join-Path $PSScriptRoot 'runtime/session.json'
if (-not (Test-Path -LiteralPath $stateFile)) { Write-Output 'No active scoreboard session.'; return }
$session = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
foreach ($item in @($session.tunnel, $session.server)) {
    $proc = Get-Process -Id $item.id -ErrorAction SilentlyContinue
    if ($proc -and $proc.StartTime.ToUniversalTime().Ticks.ToString() -eq $item.started) {
        $proc.Kill()
        $proc.WaitForExit(5000) | Out-Null
    }
}
Write-Output 'Scoreboard stopped. Scores are retained in runtime/scores.sqlite3.'
