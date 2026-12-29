# OmniGuard NVR - gestion del nodo NVR empaquetado (servicios, datos, firewall).
# Lo ejecuta el instalador (NSIS) y puede usarse a mano desde una consola de administrador:
#   powershell -ExecutionPolicy Bypass -File omniguard-nvr.ps1 -Accion Instalar|Iniciar|Detener|Desinstalar|Estado|VerClave [-Grabaciones D:\grab]
#
# Acciones:
#   Instalar    Crea datos/logs/config con permisos, genera la clave de emparejamiento y mediamtx.yml, registra y arranca los
#               servicios OmniGuardNVRMediaMTX y OmniGuardNVRAgent (WinSW, cuenta LocalService) y abre el firewall.
#   Iniciar / Detener / Estado
#   VerClave    Imprime la clave de emparejamiento (la que se escribe en OmniGuard > Dispositivos > Agregar NVR).
#   Desinstalar Quita servicios y reglas de firewall. Con -BorrarDatos tambien la clave y la configuracion.
#               Las grabaciones NUNCA se borran desde aqui.
# Solo ASCII: Windows PowerShell 5.1 lee los .ps1 sin BOM como ANSI.
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Instalar', 'Iniciar', 'Detener', 'Desinstalar', 'Estado', 'VerClave')]
    [string]$Accion,
    [string]$Grabaciones = '',
    [int]$PuertoAgente = 9810,
    [switch]$SinInicio,
    [switch]$BorrarDatos
)

$ErrorActionPreference = 'Stop'

$Raiz      = $PSScriptRoot
$NodeExe   = Join-Path $Raiz 'node\node.exe'
$AgentDir  = Join-Path $Raiz 'agent'
$AgentJs   = Join-Path $AgentDir 'src\index.js'
$MtxExe    = Join-Path $Raiz 'mediamtx\mediamtx.exe'
$WinswSrc  = Join-Path $Raiz 'winsw\WinSW.NET461.exe'
$SvcDir    = Join-Path $Raiz 'winsw'
$Plantilla = Join-Path $Raiz 'mediamtx.yml.tpl'

$Base     = Join-Path $env:ProgramData 'OmniGuardNVR'
$DataDir  = Join-Path $Base 'data'
$LogsDir  = Join-Path $Base 'logs'
$CfgDir   = Join-Path $Base 'config'
$InfoFile = Join-Path $Base 'install-info.txt'
$RecFile  = Join-Path $CfgDir 'grabaciones.txt'

$SvcAgent = 'OmniGuardNVRAgent'
$SvcMtx   = 'OmniGuardNVRMediaMTX'

function Info($m) { Write-Host "[OmniGuard NVR] $m" }
function Fallar($m) { Write-Host "[OmniGuard NVR] ERROR: $m" -ForegroundColor Red; exit 1 }
function Existe-Servicio($n) { return [bool](Get-Service -Name $n -ErrorAction SilentlyContinue) }

function Detener-Servicio($n) {
    if (-not (Existe-Servicio $n)) { return }
    $s = Get-Service -Name $n
    if ($s.Status -ne 'Stopped') {
        Info "Deteniendo $n ..."
        & sc.exe stop $n | Out-Null
        try { $s.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30)) } catch { Info "AVISO: $n no se detuvo a tiempo." }
    }
}

function Quitar-Servicio($n) {
    if (-not (Existe-Servicio $n)) { return }
    Detener-Servicio $n
    & sc.exe delete $n | Out-Null
    Info "Servicio $n eliminado."
}

# Los nombres NO empiezan con "OmniGuard " (con espacio): el desinstalador del servidor OmniGuard borra las reglas con ese prefijo.
function Reglas-Firewall {
    return @(
        @{ N = "OmniGuardNVR Agente (TCP $PuertoAgente)"; P = 'TCP'; Port = "$PuertoAgente" },
        @{ N = 'OmniGuardNVR Video WebRTC (TCP 8889)';    P = 'TCP'; Port = '8889' },
        @{ N = 'OmniGuardNVR Video ICE (UDP 8189)';       P = 'UDP'; Port = '8189' },
        @{ N = 'OmniGuardNVR Video ICE (TCP 8189)';       P = 'TCP'; Port = '8189' }
    )
}

function Quitar-Firewall {
    $nombres = @()
    foreach ($l in (& netsh.exe advfirewall firewall show rule name=all dir=in 2>$null)) {
        $m = [regex]::Match([string]$l, '^\s*(Nombre de regla|Rule Name)\s*:\s*(OmniGuardNVR .+?)\s*$')
        if ($m.Success) { $nombres += $m.Groups[2].Value }
    }
    foreach ($n in ($nombres | Sort-Object -Unique)) { & netsh.exe advfirewall firewall delete rule name="$n" | Out-Null }
}

function Obtener-IpsLan {
    $ips = @()
    $principal = ''
    try {
        $s = New-Object Net.Sockets.Socket([Net.Sockets.AddressFamily]::InterNetwork, [Net.Sockets.SocketType]::Dgram, [Net.Sockets.ProtocolType]::Udp)
        $s.Connect('8.8.8.8', 53)
        $principal = $s.LocalEndPoint.Address.ToString()
        $s.Close()
    } catch { }
    foreach ($nic in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
        if ($nic.OperationalStatus -ne 'Up' -or $nic.NetworkInterfaceType -eq 'Loopback') { continue }
        foreach ($ua in $nic.GetIPProperties().UnicastAddresses) {
            if ($ua.Address.AddressFamily -ne 'InterNetwork') { continue }
            $ip = $ua.Address.ToString()
            if ($ip -like '169.254.*' -or $ip -eq '127.0.0.1') { continue }
            if ($ips -notcontains $ip) { $ips += $ip }
        }
    }
    if (-not $principal -and $ips.Count -gt 0) { $principal = $ips[0] }
    return @{ Principal = $principal; Todas = $ips }
}

function Xml($t) { return [Security.SecurityElement]::Escape($t) }

function Escribir-XmlServicio($id, $nombre, $desc, $exe, $argumentos, $workdir, $envs) {
    $envXml = ''
    foreach ($k in $envs.Keys) { $envXml += "  <env name=`"$(Xml $k)`" value=`"$(Xml $envs[$k])`"/>`r`n" }
    $xml = @"
<service>
  <id>$id</id>
  <name>$(Xml $nombre)</name>
  <description>$(Xml $desc)</description>
  <executable>$(Xml $exe)</executable>
  <arguments>$(Xml $argumentos)</arguments>
  <workingdirectory>$(Xml $workdir)</workingdirectory>
$envXml  <logpath>$(Xml $LogsDir)</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>8</keepFiles>
  </log>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="5 sec"/>
  <onfailure action="restart" delay="15 sec"/>
  <onfailure action="restart" delay="60 sec"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>15 sec</stoptimeout>
</service>
"@
    $wrapper = Join-Path $SvcDir "$id.exe"
    Copy-Item -LiteralPath $WinswSrc -Destination $wrapper -Force
    [IO.File]::WriteAllText((Join-Path $SvcDir "$id.xml"), $xml, (New-Object Text.UTF8Encoding($false)))
    return $wrapper
}

function Registrar-Servicio($wrapper, $id) {
    & $wrapper install
    if ($LASTEXITCODE -ne 0) { Fallar "No se pudo registrar el servicio $id (WinSW codigo $LASTEXITCODE)." }
    & sc.exe config $id obj= "NT AUTHORITY\LocalService" | Out-Null
    if ($LASTEXITCODE -ne 0) { Fallar "No se pudo asignar LocalService a $id." }
}

function Carpeta-Grabaciones {
    if ($Grabaciones) { return $Grabaciones.Trim().TrimEnd('\') }
    if (Test-Path -LiteralPath $RecFile) {
        $t = (Get-Content -LiteralPath $RecFile -Raw).Trim()
        if ($t) { return $t }
    }
    return (Join-Path $Base 'recordings')
}

function Esperar-Agente {
    $limite = (Get-Date).AddSeconds(40)
    while ((Get-Date) -lt $limite) {
        try {
            $c = New-Object Net.Sockets.TcpClient
            $c.Connect('127.0.0.1', $PuertoAgente)
            $c.Close()
            return $true
        } catch { Start-Sleep -Milliseconds 800 }
    }
    return $false
}

function Clave-Nodo {
    $env:NVR_DATA_DIR = $DataDir
    $salida = & $NodeExe $AgentJs --show-key
    if ($LASTEXITCODE -ne 0) { return $null }
    return ([string]($salida | Select-Object -First 1)).Trim()
}

switch ($Accion) {

    'Estado' {
        foreach ($n in @($SvcMtx, $SvcAgent)) {
            $s = Get-Service -Name $n -ErrorAction SilentlyContinue
            if ($s) { Info "$n : $($s.Status)" } else { Info "$n : no instalado" }
        }
    }

    'Detener' {
        Detener-Servicio $SvcAgent
        Detener-Servicio $SvcMtx
    }

    'Iniciar' {
        foreach ($n in @($SvcMtx, $SvcAgent)) {
            if (Existe-Servicio $n) { & sc.exe start $n | Out-Null }
        }
    }

    'VerClave' {
        $k = Clave-Nodo
        if (-not $k) { Fallar 'Todavia no hay clave (instale o inicie el servicio OmniGuardNVRAgent).' }
        Write-Output $k
    }

    'Desinstalar' {
        Quitar-Servicio $SvcAgent
        Quitar-Servicio $SvcMtx
        Quitar-Firewall
        if ($BorrarDatos) {
            if (Test-Path -LiteralPath $Base) { Remove-Item -LiteralPath $Base -Recurse -Force; Info "Datos eliminados: $Base" }
        } else {
            foreach ($d in @($CfgDir, $LogsDir)) { if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force } }
            Remove-Item -LiteralPath $InfoFile -Force -ErrorAction SilentlyContinue
            Info "Datos (clave y estado) conservados en $DataDir"
        }
        Info 'Las grabaciones no se borran.'
    }

    'Instalar' {
        foreach ($f in @($NodeExe, $AgentJs, $MtxExe, $WinswSrc, $Plantilla)) {
            if (-not (Test-Path -LiteralPath $f)) { Fallar "Falta un archivo del NVR empaquetado: $f" }
        }
        $RecDir = Carpeta-Grabaciones

        # 1) Reinstalacion limpia
        Quitar-Servicio $SvcAgent
        Quitar-Servicio $SvcMtx

        # 2) Carpetas y permisos: SYSTEM y Administradores control total; LocalService (cuenta de los servicios) modificar
        foreach ($d in @($Base, $DataDir, $LogsDir, $CfgDir)) { New-Item -ItemType Directory -Force $d | Out-Null }
        New-Item -ItemType Directory -Force $RecDir | Out-Null
        foreach ($d in @($Base, $DataDir, $LogsDir)) {
            & icacls.exe $d /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
            if ($LASTEXITCODE -ne 0) { Fallar "icacls fallo en $d." }
        }
        & icacls.exe $CfgDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' | Out-Null
        # La carpeta de grabaciones puede estar en otro disco: solo se AGREGA permiso, sin cortar la herencia que ya tenga
        & icacls.exe $RecDir /grant '*S-1-5-19:(OI)(CI)M' '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
        if ($LASTEXITCODE -ne 0) { Fallar "icacls fallo en la carpeta de grabaciones $RecDir." }
        [IO.File]::WriteAllText($RecFile, $RecDir, (New-Object Text.UTF8Encoding($false)))

        # 3) Clave de emparejamiento (se conserva si ya existia)
        $env:NVR_DATA_DIR = $DataDir
        & $NodeExe $AgentJs --init-key
        if ($LASTEXITCODE -ne 0) { Fallar 'No se pudo crear la clave de emparejamiento.' }

        # 4) IP LAN y mediamtx.yml
        $lan = Obtener-IpsLan
        $hosts = @($lan.Todas)
        if ($lan.Principal -and ($hosts -notcontains $lan.Principal)) { $hosts = @($lan.Principal) + $hosts }
        $hosts += '127.0.0.1'
        $hostsTxt = ($hosts | ForEach-Object { '"' + $_ + '"' }) -join ', '
        $recYml = ($RecDir -replace '\\', '/')
        $yml = (Get-Content -LiteralPath $Plantilla -Raw).Replace('__AGENT_PORT__', "$PuertoAgente").Replace('__LAN_HOSTS__', $hostsTxt).Replace('__RECORDINGS_DIR__', $recYml)
        $ymlOut = Join-Path $CfgDir 'mediamtx.yml'
        [IO.File]::WriteAllText($ymlOut, $yml, (New-Object Text.UTF8Encoding($false)))

        # 5) Servicios (WinSW)
        $envAgent = [ordered]@{
            NODE_ENV           = 'production'
            NVR_PORT           = "$PuertoAgente"
            NVR_DATA_DIR       = $DataDir
            NVR_RECORDINGS_DIR = $RecDir
        }
        $wA = Escribir-XmlServicio $SvcAgent 'OmniGuard NVR Agente' 'Agente del nodo NVR de OmniGuard (control firmado, video y reproduccion).' `
            $NodeExe 'src\index.js' $AgentDir $envAgent
        $wM = Escribir-XmlServicio $SvcMtx 'OmniGuard NVR MediaMTX' 'MediaMTX del nodo NVR de OmniGuard (grabacion y video).' `
            $MtxExe ('"' + $ymlOut + '"') (Split-Path $MtxExe) ([ordered]@{})
        Registrar-Servicio $wM $SvcMtx
        Registrar-Servicio $wA $SvcAgent
        Info 'Servicios registrados (inicio automatico, reinicio ante fallo, cuenta LocalService).'

        # 6) Firewall (perfiles privado y dominio)
        Quitar-Firewall
        foreach ($r in (Reglas-Firewall)) {
            & netsh.exe advfirewall firewall add rule name="$($r.N)" dir=in action=allow protocol=$($r.P) localport=$($r.Port) profile=private,domain | Out-Null
            if ($LASTEXITCODE -ne 0) { Fallar "No se pudo crear la regla de firewall $($r.N)." }
        }
        Info 'Reglas de firewall creadas (perfiles privado y dominio).'

        # 7) Inicio y comprobacion
        $ok = $true
        if (-not $SinInicio) {
            & sc.exe start $SvcMtx | Out-Null
            & sc.exe start $SvcAgent | Out-Null
            $ok = Esperar-Agente
            if ($ok) { Info 'El agente responde.' } else { Write-Host '[OmniGuard NVR] AVISO: el agente no respondio en 40 s. Revise C:\ProgramData\OmniGuardNVR\logs.' -ForegroundColor Yellow }
        }

        $ipTxt = if ($lan.Principal) { $lan.Principal } else { '127.0.0.1' }
        [IO.File]::WriteAllText($InfoFile, ($ipTxt + "`r`n"), (New-Object Text.UTF8Encoding($false)))
        Info "Direccion del NVR: $ipTxt  (puerto del agente $PuertoAgente)"
        Info "Grabaciones: $RecDir  |  Datos: $DataDir  |  Logs: $LogsDir"
        if (-not $ok) { exit 2 }
    }
}
exit 0
