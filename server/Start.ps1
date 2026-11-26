param([string]$TunnelExe, [string]$PythonExe, [int]$Port = 8765)
$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot 'runtime'
$stateFile = Join-Path $runtime 'session.json'
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
if (Test-Path -LiteralPath $stateFile) {
    $old = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    foreach ($item in @($old.server, $old.tunnel)) {
        $active = Get-Process -Id $item.id -ErrorAction SilentlyContinue
        if ($active -and $active.StartTime.ToUniversalTime().Ticks.ToString() -eq $item.started) {
            throw "A session is already active. Check runtime/session.json or run Stop.ps1 first."
        }
    }
}
if (-not $PythonExe) { $PythonExe = (Get-Command python.exe -ErrorAction Stop).Source }
if (-not $TunnelExe) { $TunnelExe = Join-Path $runtime 'cloudflared.exe' }
$expected = '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113'
if (-not (Test-Path -LiteralPath $TunnelExe)) {
    $url = 'https://github.com/cloudflare/cloudflared/releases/download/2026.11.2/cloudflared-windows-amd64.exe'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $TunnelExe
}
if ((Get-FileHash -LiteralPath $TunnelExe -Algorithm SHA256).Hash -ne $expected) {
    throw 'The tunnel binary differs from the official release checksum.'
}
$probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
try { $probe.Start() } finally { $probe.Stop() }
$localUrl = "http://127.0.0.1:$Port"
$log = Join-Path $runtime 'tunnel.log'
$server = Start-Process -FilePath $PythonExe -ArgumentList @('server.py','--port',$Port,'--db','runtime/scores.sqlite3') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardError (Join-Path $runtime 'server.log') -PassThru
try {
    $ready = $false
    for ($i=0; $i -lt 20; $i++) {
        if ($server.HasExited) { throw 'Scoreboard did not start. See runtime/server.log.' }
        try { $ready = (Invoke-RestMethod -Uri "$localUrl/health" -TimeoutSec 2).ok } catch {}
        if ($ready) { break }
        Start-Sleep -Milliseconds 300
    }
    if (-not $ready) { throw 'Local scoreboard did not respond.' }
    $tunnel = Start-Process -FilePath $TunnelExe -ArgumentList @('tunnel','--no-autoupdate','--protocol','http2','--url',$localUrl) -WindowStyle Hidden -RedirectStandardError $log -RedirectStandardOutput (Join-Path $runtime 'tunnel-out.log') -PassThru
    $address = $null
    for ($i=0; $i -lt 60; $i++) {
        if ($tunnel.HasExited) { throw 'Tunnel did not start. See runtime/tunnel.log.' }
        $logText = [string]::Concat('', (Get-Content -LiteralPath $log -Raw -ErrorAction SilentlyContinue))
        $match = [regex]::Match($logText,'https://[a-z0-9-]+\.trycloudflare\.com')
        if ($match.Success) { $address = $match.Value; break }
        Start-Sleep -Seconds 1
    }
    if (-not $address) { throw 'No public URL was assigned. See runtime/tunnel.log.' }
    $state = @{
        url = $address
        server = @{ id = $server.Id; started = $server.StartTime.ToUniversalTime().Ticks.ToString() }
        tunnel = @{ id = $tunnel.Id; started = $tunnel.StartTime.ToUniversalTime().Ticks.ToString() }
    }
    $state | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding utf8
    Write-Output "Scoreboard address: $address"
    Write-Output "Set window.SCOREBOARD_URL in assets/config.js to this address, then publish that file."
} catch {
    if ($tunnel -and -not $tunnel.HasExited) { $tunnel.Kill() }
    if (-not $server.HasExited) { $server.Kill() }
    throw
}
