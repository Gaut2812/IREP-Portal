# Shared Windows PowerShell 5.1 / PowerShell 7 local launcher.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$api = Join-Path $root 'apps\api'
$web = Join-Path $root 'apps\web'
$compose = Join-Path $root 'infra\workspaces\compose.yml'
$manifest = Join-Path $root 'infra\workspaces\images.yml'
$state = Join-Path $env:LOCALAPPDATA 'IREP-Portal'
$keyFile = Join-Path $state 'workspace.dpapi'
$profiles = 'python','notebook','java','cpp','web','database'
$services = @{gateway='irep-lab-gateway'; egress='irep-lab-egress'; manager='irep-workspaces-manager-1'}
$tag = '2'

function Get-IrepPython {
    $candidates = @($env:API_PYTHON)
    foreach ($dir in $api,$root) {
        foreach ($name in '.venv','venv','.venv-v2') {
            $candidates += Join-Path $dir "$name\Scripts\python.exe"
        }
    }
    $candidates += 'python.exe'
    Push-Location $api
    try {
        foreach ($candidate in $candidates) {
            if (!$candidate) { continue }
            $exe = Get-Command $candidate -ErrorAction SilentlyContinue
            if (!$exe) { continue }
            try { & $exe.Source -c 'import fastapi,uvicorn,sqlalchemy,pydantic_settings,httpx' 2>$null }
            catch { continue }
            if (!$LASTEXITCODE) { return $exe.Source }
        }
        throw 'No usable API Python found. Set API_PYTHON to the existing interpreter.'
    } finally { Pop-Location }
}

function Initialize-IrepDocker([bool]$allowStart = $false) {
    if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)) {
        foreach ($dir in "$env:LOCALAPPDATA\Programs\DockerDesktop","$env:ProgramFiles\Docker\Docker") {
            if (Test-Path "$dir\resources\bin\docker.exe") {
                $env:Path = "$dir\resources\bin;$env:Path"
                break
            }
        }
    }
    if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)) { throw 'Docker Desktop CLI not found.' }
    try { $engine = docker.exe info --format '{{.OSType}} {{.ServerVersion}}' 2>$null }
    catch { $engine = $null }
    if (!$engine -and $allowStart) {
        Write-Host 'Waiting for Docker Desktop...'
        docker.exe desktop start --timeout 120
        if ($LASTEXITCODE) { throw 'Start Docker Desktop and retry.' }
        $engine = docker.exe info --format '{{.OSType}} {{.ServerVersion}}'
    }
    if ($LASTEXITCODE -or $engine -notmatch '^linux ') { throw 'Start Docker Desktop with Linux containers and retry.' }
    Write-Host "Docker engine $engine"
    docker.exe compose version
    if ($LASTEXITCODE) { throw 'Docker Compose required.' }
}

function Get-IrepKey([bool]$create) {
    if (Test-Path $keyFile) {
        $saved = Get-Content -LiteralPath $keyFile | ConvertTo-SecureString
        return [pscredential]::new('irep',$saved).GetNetworkCredential().Password
    }
    $key = $env:IREP_WORKSPACE_KEY
    if (!$key -and (Test-Path "$api\.env")) {
        foreach ($line in Get-Content -LiteralPath "$api\.env") {
            if ($line -match '^\s*(?:export\s+)?IREP_WORKSPACE_KEY\s*=\s*(\S+)') {
                $key = $Matches[1].Trim('"',"'")
            }
        }
    }
    if (!$key) {
        if (!$create) { throw 'No saved workspace key. Run start-irep.ps1 first.' }
        $existing = docker.exe ps -aq --filter 'name=^/irep-workspaces-manager-1$'
        if ($LASTEXITCODE) { throw 'Unable to verify manager state.' }
        if ($existing) {
            throw 'Existing manager detected. Run start-irep.ps1 once from the shell with the existing IREP_WORKSPACE_KEY to import it.'
        }
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $key = [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
        # Save a fresh key before Compose starts, even if a later build or health check fails.
        ConvertTo-SecureString -String $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Encoding ASCII -LiteralPath $keyFile
    }
    if ($key -cnotmatch '^[!-~]{32,}$') { throw 'Invalid workspace key format.' }
    return $key
}

function Get-IrepContainer($service) {
    $id = docker.exe ps --no-trunc --filter "name=^/$($services[$service])$" --filter 'label=com.docker.compose.project=irep-workspaces' --filter "label=com.docker.compose.service=$service" --format '{{.ID}}'
    if ($LASTEXITCODE) { throw 'Cannot list workspace containers.' }
    return $id
}

function Test-IrepPort([int]$port) {
    return [bool]([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
        Where-Object { $_.Port -eq $port })
}

function Enable-IrepKvm {
    # Linux, DevOps, Cloud and Networking labs are virtual machines. Docker Desktop's Linux VM has KVM as a module that is
    # not loaded. Load it, and let group 36 use it. Lost when Docker Desktop restarts, so this runs at every start.
    $script = 'modprobe kvm-intel 2>/dev/null || modprobe kvm-amd 2>/dev/null; test -c /dev/kvm && chgrp 36 /dev/kvm && chmod 660 /dev/kvm'
    try { wsl.exe -d docker-desktop -- sh -c $script 2>$null | Out-Null } catch { }
    if ($LASTEXITCODE) { Write-Host 'Virtual machine labs unavailable: no KVM in the Docker VM. Other labs work.' }
}

function Start-IrepDocker($key) {
    Enable-IrepKvm
    $tags = docker.exe image ls --format '{{.Repository}}:{{.Tag}}'
    if ($LASTEXITCODE) { throw 'Docker image discovery failed.' }
    $missing = @($profiles | Where-Object { $tags -notcontains "irep-project-${_}:$tag" })
    if ($missing.Count) {
        Write-Host "Building missing profiles $missing"
        docker.exe compose -f $manifest --profile cpu build @missing
        if ($LASTEXITCODE) { throw 'Profile build failed.' }
    }
    $start = @()
    foreach ($service in 'gateway','egress','manager') {
        if (!(Get-IrepContainer $service)) {
            $port = @{gateway=19842; manager=19841}[$service]
            if ($port -and (Test-IrepPort $port)) { throw "Workspace port $port is occupied." }
            $start += $service
        }
    }
    $env:IREP_WORKSPACE_KEY = $key
    try {
        # Rebuilds from cache and replaces a service only when its code or settings changed.
        docker.exe compose -f $compose up -d --build --wait --wait-timeout 100
        $code = $LASTEXITCODE
        foreach ($service in $start) {
            $id = Get-IrepContainer $service
            if ($id) { Set-Content -LiteralPath "$state\$service.id" -Value $id }
        }
        if ($code) { throw 'Workspace Compose startup failed.' }
    } finally { $env:IREP_WORKSPACE_KEY = $null }
}

function Wait-IrepHttp($url, $seconds=90) {
    $deadline = (Get-Date).AddSeconds($seconds)
    do {
        try {
            return Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 8
        } catch {
            if ((Get-Date) -gt $deadline) { throw "Readiness failed at $url. See logs in $state." }
            Start-Sleep -Milliseconds 800
        }
    } while ($true)
}

function Test-IrepManager($key) {
    foreach ($service in 'gateway','egress','manager') {
        if (!(Get-IrepContainer $service)) { throw "Workspace $service is not running." }
    }
    $gateway = Wait-IrepHttp 'http://127.0.0.1:19842/health' 25
    if ($gateway.Headers['Content-Security-Policy'] -notlike "*'self' $portal;*") {
        throw "Gateway expects another origin. Use the configured portal origin or recreate only the idle gateway for $portal."
    }
    Write-Host "Gateway healthy on 19842 for $portal"
    $null = Wait-IrepHttp 'http://127.0.0.1:19841/health' 25
    try {
        $result = Invoke-RestMethod -Uri 'http://127.0.0.1:19841/' -Method Post -ContentType 'application/json' -Headers @{Authorization="Bearer $key"} -Body '{"action":"overview","owner":"diagnostic"}' -MaximumRedirection 0 -TimeoutSec 15
    } catch {
        if ($_.Exception.Response.StatusCode -eq 403) { throw 'Manager authentication failed. Check the saved key.' }
        throw 'Manager overview failed. Check Docker and manager logs.'
    }
    $missing = @($profiles | Where-Object { $result.profiles -notcontains $_ })
    if ($missing.Count) { throw "Manager could not find profiles $missing" }
    $cpu = $result.machines.'CPU Standard'
    if (!$cpu -or $cpu[0] -lt 1 -or $cpu[1] -lt 1) { throw 'No CPU Standard runtime registered.' }
    Write-Host "Manager authenticated on 19841. Profiles $($result.profiles -join ', ')"
    Write-Host "CPU Standard $($cpu[0]) vCPU, $($cpu[1]) GiB. Seats $($result.used) of $($result.seats) in use. GPU $($result.gpuName)"
}

function Get-IrepProcess($name) {
    $file = "$state\$name.json"
    if (!(Test-Path $file)) { return }
    $record = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
    $p = Get-Process -Id $record.id -ErrorAction SilentlyContinue
    if ($p -and $p.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.ticks -and $p.Path -eq $record.path -and $record.root -eq $root) {
        return $p
    }
}

function Start-IrepProcess($name,$exe,$arguments,$cwd,$port) {
    $p = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $cwd -WindowStyle Hidden -PassThru -RedirectStandardOutput "$state\$name.log" -RedirectStandardError "$state\$name.err.log"
    # Process.Path can be null until Windows finishes loading the executable.
    @{ id=$p.Id; ticks=$p.StartTime.ToUniversalTime().Ticks.ToString(); path=$exe; root=$root; port=$port } |
        ConvertTo-Json | Set-Content -LiteralPath "$state\$name.json"
}

function Stop-IrepServices {
    foreach ($name in 'web','api') {
        $p = Get-IrepProcess $name
        if ($p) {
            taskkill.exe /PID $p.Id /T /F
            if ($LASTEXITCODE) { throw "Could not stop $name." }
        }
    }
    foreach ($name in 'manager','egress','gateway') {
        $file = "$state\$name.id"
        if (!(Test-Path $file)) { continue }
        $id = Get-Content -LiteralPath $file
        if (!$id) { continue }
        Initialize-IrepDocker
        if ((Get-IrepContainer $name) -eq $id) {
            if ($name -eq 'manager') {
                # A restart keeps the students' workspaces running. Switching off for good ends them cleanly, files stay.
                try {
                    $null = Invoke-RestMethod -Uri 'http://127.0.0.1:19841/' -Method Post -ContentType 'application/json' -Headers @{Authorization="Bearer $(Get-IrepKey $false)"} -Body '{"action":"admin-drain"}' -TimeoutSec 120
                } catch { Write-Host 'Running workspaces could not be ended. The next start takes them over.' }
            }
            docker.exe stop $id
            if ($LASTEXITCODE) { throw "Could not stop $name." }
        }
        Clear-Content -LiteralPath $file
    }
    Write-Host 'Managed services stopped. Pre-existing containers and project volumes retained.'
}

function Invoke-IrepLocal($action) {
    $previous = @{}
    foreach ($name in 'Path','IREP_WORKSPACE_KEY','IREP_PORTAL_ORIGIN','PUBLIC_BASE_URL','NEXT_PUBLIC_API_URL','NEXT_PUBLIC_USE_MOCKS') {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name)
    }
    [void](New-Item -ItemType Directory -Force -Path $state)
    $lock = [IO.File]::Open("$state\run.lock",'OpenOrCreate','ReadWrite','None')
    try {
        if ($action -eq 'stop') { Stop-IrepServices; return }
        $start = $action -eq 'start'
        $webPort = if ($env:IREP_WEB_PORT) { [int]$env:IREP_WEB_PORT } elseif ($env:IREP_PORTAL_ORIGIN) { ([uri]$env:IREP_PORTAL_ORIGIN).Port } else { 3018 }
        $apiPort = if ($env:IREP_API_PORT) { [int]$env:IREP_API_PORT } else { 8018 }
        $portal = "http://localhost:$webPort"
        $base = "http://localhost:$apiPort/api/v1"
        $ports = @{api=$apiPort; web=$webPort}
        if ($webPort -eq $apiPort) { throw 'API and web ports must be distinct.' }
        foreach ($name in 'api','web') {
            $port = $ports[$name]
            if ($port -lt 1024 -or $port -gt 65535 -or $port -in 19841,19842) { throw "Invalid $name port." }
            $p = Get-IrepProcess $name
            if ($p) {
                if ((Get-Content -Raw "$state\$name.json" | ConvertFrom-Json).port -ne $port) { throw 'Port settings changed. Run stop-irep.ps1 first.' }
            } elseif (Test-IrepPort $port) { throw "Port $port is in use by an unmanaged process. No process was stopped." }
        }
        Initialize-IrepDocker $start
        $python = Get-IrepPython
        Write-Host "API interpreter $python"
        $key = Get-IrepKey $start
        $env:IREP_WORKSPACE_KEY = $null
        $env:IREP_PORTAL_ORIGIN = $portal
        if ($start) { Start-IrepDocker $key }
        Test-IrepManager $key
        if ($start -and !(Test-Path $keyFile)) {
            ConvertTo-SecureString -String $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Encoding ASCII -LiteralPath $keyFile
        }
        if ($start -and !(Get-IrepProcess 'api')) {
            $env:PUBLIC_BASE_URL = $portal
            $env:IREP_WORKSPACE_KEY = $key
            try {
                Start-IrepProcess api $python "-m uvicorn main:app --host 127.0.0.1 --port $apiPort --no-access-log" $api $apiPort
            } finally { $env:IREP_WORKSPACE_KEY = $null }
        }
        if (!(Get-IrepProcess 'api')) { throw 'Managed API not running.' }
        $health = Wait-IrepHttp "http://127.0.0.1:$apiPort/health"
        if (($health.Content | ConvertFrom-Json).status -ne 'healthy') { throw 'Unexpected API response.' }
        $route = "http://127.0.0.1:$apiPort/api/v1/dev/labs/workspaces"
        $cors = Invoke-WebRequest -UseBasicParsing -Method Options -Uri $route -Headers @{Origin=$portal; 'Access-Control-Request-Method'='GET'; 'Access-Control-Request-Headers'='authorization'}
        if ($cors.Headers['Access-Control-Allow-Origin'] -ne $portal) { throw 'Portal origin is not allowed by API.' }
        try {
            $null = Invoke-WebRequest -UseBasicParsing -Uri $route
            throw 'Expected authenticated workspace route.'
        } catch {
            if ([int]$_.Exception.Response.StatusCode -ne 401) { throw 'Workspace route unavailable or unprotected. Check development environment.' }
        }
        Write-Host "FastAPI ready at $base. CORS and bearer challenge verified."
        if ($start -and !(Get-IrepProcess 'web')) {
            $env:NEXT_PUBLIC_API_URL = $base
            $env:NEXT_PUBLIC_USE_MOCKS = 'false'
            Push-Location $web
            try {
                node.exe scripts/prepare-browser-assets.mjs
                if ($LASTEXITCODE) { throw 'Could not prepare browser assets.' }
                Start-IrepProcess web (Get-Command node.exe).Source "node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port $webPort" $web $webPort
            } finally { Pop-Location }
        }
        if (!(Get-IrepProcess 'web')) { throw 'Managed frontend not running.' }
        $null = Wait-IrepHttp "http://127.0.0.1:$webPort/login" 150
        Write-Host "Next.js ready. Open $portal"
    } finally {
        foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name,$previous[$name]) }
        $lock.Dispose()
    }
}
