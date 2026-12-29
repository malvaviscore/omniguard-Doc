# OmniGuard - instala Asterisk 20 dentro de WSL2 (Ubuntu 24.04) para la telefonia / intercomunicadores SIP.
#   powershell -ExecutionPolicy Bypass -File install-asterisk-wsl.ps1 [-PublicHost 192.168.1.10]
#   powershell -ExecutionPolicy Bypass -File install-asterisk-wsl.ps1 -SoloIntegrar [-PublicHost 192.168.1.10]
#   powershell -ExecutionPolicy Bypass -File install-asterisk-wsl.ps1 -Uninstall
# Requiere ejecutarse como Administrador, con la MISMA cuenta que inicia sesion en el equipo (la distro de WSL y la
# tarea de inicio son por usuario). Es idempotente.
#   -SoloIntegrar  no reinstala ni toca .wslconfig: toma la clave y el certificado de la distro que ya existe,
#                  corrige la tarea de inicio y el firewall y entrega la configuracion a OmniGuard.
#   -Continuar     lo usa la tarea que retoma la instalacion despues de reiniciar Windows.
# Codigos de salida: 0 correcto, 1 error, 10 requiere reiniciar Windows.
# Los textos son ASCII (compatible con Windows PowerShell 5.1).
param(
    [string]$PublicHost = '',
    [string]$DataDir = 'C:\ProgramData\OmniControl',
    [string]$Distro = 'OmniGuard-Asterisk',
    [switch]$Uninstall,
    [switch]$SoloIntegrar,
    [switch]$Continuar
)
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$WslDir = Join-Path $DataDir 'asterisk-wsl'
$TaskName = 'OmniGuard Asterisk (WSL)'
$TareaContinuar = 'OmniGuard Asterisk (continuar)'
$FwPrefix = 'OmniGuard Asterisk'
$env:WSL_UTF8 = '1'
. (Join-Path $Here 'omniguard-telefonia.ps1')

function Fallar($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }
function Paso($m) { Write-Host "==> $m" -ForegroundColor Cyan }

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Fallar 'Ejecute este script como Administrador.'
}

function Quitar-Firewall {
    Get-NetFirewallRule -DisplayName "$FwPrefix*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}

# Ejecuta wsl.exe sin que lo que escriba en stderr corte el script. Deja el codigo en $LASTEXITCODE.
function Invoke-Wsl([string[]]$argumentos) {
    $ErrorActionPreference = 'Continue'
    & wsl.exe @argumentos
}

function Existe-Distro {
    $ErrorActionPreference = 'Continue'
    return [bool]((& wsl.exe -l -q 2>$null) -replace "`0", '' | Where-Object { $_.Trim() -eq $Distro })
}

# Lee un archivo de la distro sin mostrarlo ('' si no se puede).
function Leer-DeDistro([string]$ruta) {
    $ErrorActionPreference = 'Continue'
    $b64 = (& wsl.exe -d $Distro -u root -e base64 -w0 $ruta 2>$null) -join ''
    if ($LASTEXITCODE -ne 0 -or -not $b64) { return '' }
    return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64.Trim()))
}

function Leer-Huella {
    $ErrorActionPreference = 'Continue'
    $t = (& wsl.exe -d $Distro -u root -e openssl x509 -in /etc/asterisk/keys/omniguard.crt -noout -fingerprint -sha256 2>$null) -join ''
    if ($LASTEXITCODE -ne 0) { return '' }
    return ($t -replace '^.*=', '').Trim()
}

# Carpeta temporal solo para el usuario actual, Administradores y SYSTEM (contiene la clave ARI).
function Nueva-CarpetaPrivada([string]$ruta) {
    if (Test-Path -LiteralPath $ruta) { Remove-Item -LiteralPath $ruta -Recurse -Force }
    New-Item -ItemType Directory -Force $ruta | Out-Null
    $yo = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls.exe $ruta /inheritance:r /grant:r "*${yo}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE -ne 0) { Fallar 'No se pudo proteger la carpeta temporal.' }
}

function Abrir-Firewall {
    Paso 'Reglas de firewall (Privado y Dominio)'
    Quitar-Firewall
    New-NetFirewallRule -DisplayName "$FwPrefix SIP UDP 5060" -Direction Inbound -Protocol UDP -LocalPort 5060 -Action Allow -Profile Private, Domain | Out-Null
    New-NetFirewallRule -DisplayName "$FwPrefix RTP UDP 10000-10199" -Direction Inbound -Protocol UDP -LocalPort 10000-10199 -Action Allow -Profile Private, Domain | Out-Null
    New-NetFirewallRule -DisplayName "$FwPrefix WSS TCP 8089" -Direction Inbound -Protocol TCP -LocalPort 8089 -Action Allow -Profile Private, Domain | Out-Null
}

# La distro es por usuario (no existe para SYSTEM): la tarea corre como el usuario actual al iniciar su sesion.
# conhost --headless evita la ventana de consola.
function Registrar-TareaInicio {
    Paso 'Tarea de inicio (al iniciar sesion)'
    $usuario = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $sys = Join-Path $env:SystemRoot 'System32'
    $accion = New-ScheduledTaskAction -Execute (Join-Path $sys 'conhost.exe') -Argument "--headless `"$sys\wsl.exe`" -d $Distro -u root -- /usr/local/bin/omniguard-asterisk.sh"
    $disp = New-ScheduledTaskTrigger -AtLogOn -User $usuario
    $quien = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited
    $cfg = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    }
    Register-ScheduledTask -TaskName $TaskName -Action $accion -Trigger $disp -Principal $quien -Settings $cfg | Out-Null
    Start-ScheduledTask -TaskName $TaskName
}

# Deja la configuracion para el servidor OmniGuard y lo reinicia si esta en marcha.
function Entregar-Config($usuarioAri, $clave, $huella) {
    $sonidos = Join-Path $DataDir 'sip-sounds'
    New-Item -ItemType Directory -Force $sonidos | Out-Null
    $cfg = New-ConfigTelefonia -Url 'http://127.0.0.1:8088' -Usuario $usuarioAri -Clave $clave -HostPublico $PublicHost -Huella $huella -DirLocal $sonidos -DirAsterisk (ConvertTo-RutaWsl $sonidos)
    Escribir-ConfigTelefonia $DataDir $cfg
    try {
        if (Reiniciar-ServidorOmniGuard) { Write-Host 'Servicio OmniGuard reiniciado para importar la configuracion.' }
        else { Write-Host 'El servidor OmniGuard importara la configuracion al arrancar.' }
    } catch { Write-Host "AVISO: no se pudo reiniciar el servicio OmniGuard: $($_.Exception.Message)" }
    Write-Host 'Nota: Asterisk se inicia cuando este usuario inicia sesion en Windows.'
}

# Devuelve $true si WSL2 se puede usar (solo consulta, no cambia nada).
function Probar-Wsl {
    $ErrorActionPreference = 'Continue'
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) { return $false }
    $vmp = Get-CimInstance Win32_OptionalFeature -Filter "Name='VirtualMachinePlatform'" -ErrorAction SilentlyContinue
    if ($vmp -and $vmp.InstallState -ne 1) { return $false }
    & wsl.exe --status 2>$null | Out-Null
    return ($LASTEXITCODE -eq 0)
}

# Tarea unica que retoma la instalacion al iniciar sesion (sin secretos en sus parametros).
function Registrar-Continuacion {
    $usuario = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $argumentos = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $Here 'install-asterisk-wsl.ps1')`" -PublicHost $PublicHost -DataDir `"$DataDir`" -Distro $Distro -Continuar"
    $accion = New-ScheduledTaskAction -Execute $ps -Argument $argumentos
    $disp = New-ScheduledTaskTrigger -AtLogOn -User $usuario
    $quien = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Highest
    $cfg = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
    Register-ScheduledTask -TaskName $TareaContinuar -Action $accion -Trigger $disp -Principal $quien -Settings $cfg -Force | Out-Null
}

# Cambia o agrega clave=valor dentro de [seccion]. Si ya tiene ese valor, deja la linea como esta.
function Poner-Clave([string[]]$ls, [string]$seccion, [string]$clave, [string]$valor) {
    $out = New-Object System.Collections.Generic.List[string]
    $en = $false; $hecho = $false; $vista = $false
    foreach ($l in $ls) {
        if ($l -match '^\s*\[(.+)\]\s*$') {
            if ($en -and -not $hecho) { $out.Add("$clave=$valor"); $hecho = $true }
            $en = ($Matches[1] -eq $seccion); if ($en) { $vista = $true }
            $out.Add($l); continue
        }
        if ($en -and $l -match "^\s*$([regex]::Escape($clave))\s*=(.*)$") {
            if ($Matches[1].Trim() -eq $valor) { $out.Add($l) } else { $out.Add("$clave=$valor") }
            $hecho = $true; continue
        }
        $out.Add($l)
    }
    if ($en -and -not $hecho) { $out.Add("$clave=$valor"); $hecho = $true }
    if (-not $vista) { $out.Add("[$seccion]"); $out.Add("$clave=$valor") }
    return , @($out)
}

# Ajusta .wslconfig. Solo escribe (con copia de respaldo) si algo cambia; devuelve $true en ese caso.
function Actualizar-WslConfig([string]$ruta) {
    $existe = Test-Path -LiteralPath $ruta
    $antes = @(); if ($existe) { $antes = @([IO.File]::ReadAllLines($ruta)) }
    $lines = Poner-Clave $antes 'wsl2' 'networkingMode' 'mirrored'
    $lines = Poner-Clave $lines 'wsl2' 'vmIdleTimeout' '-1'
    $lines = Poner-Clave $lines 'experimental' 'hostAddressLoopback' 'true'
    if (($lines -join "`n") -ceq ($antes -join "`n")) { return $false }
    if ($existe) {
        $copia = "$ruta.omniguard-bak"
        if (Test-Path -LiteralPath $copia) {
            # No se pisa una copia anterior con contenido distinto.
            if ((Get-FileHash -LiteralPath $copia).Hash -ne (Get-FileHash -LiteralPath $ruta).Hash) {
                Copy-Item -LiteralPath $ruta -Destination ("$copia." + (Get-Date -Format 'yyyyMMdd-HHmmss'))
            }
        } else {
            Copy-Item -LiteralPath $ruta -Destination $copia
        }
    }
    [IO.File]::WriteAllText($ruta, (($lines -join "`r`n") + "`r`n"), (New-Object Text.UTF8Encoding($false)))
    return $true
}

function Instalar-Asterisk {
    # La red "mirrored" de WSL, sin la cual los intercomunicadores no llegan a Asterisk, existe desde Windows 11 22H2.
    $compilacion = [Environment]::OSVersion.Version.Build
    if ($compilacion -lt 22621) { Fallar "Este Windows (compilacion $compilacion) no puede alojar Asterisk: hace falta Windows 11 22H2 o posterior. Use un Asterisk en otro equipo (Linux) y elija 'Conectar con otro Asterisk'." }
    # ---------- 2. WSL ----------
    Paso 'Comprobando WSL2'
    if (-not (Existe-Distro) -and -not (Probar-Wsl)) {
        if ($Continuar) { Fallar 'WSL2 sigue sin estar disponible. Revise que la virtualizacion este activada en la BIOS/UEFI y ejecute "wsl --install --no-distribution".' }
        Paso 'Instalando WSL (wsl --install --no-distribution)'
        Invoke-Wsl @('--install', '--no-distribution')
        if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 3010) { Fallar "No se pudo instalar WSL (codigo $LASTEXITCODE)." }
        if (-not (Probar-Wsl)) {
            Registrar-Continuacion
            Write-Host 'WSL se instalo. REINICIE Windows: la configuracion de la telefonia sigue al iniciar sesion.' -ForegroundColor Yellow
            exit 10
        }
    }

    # ---------- 3. .wslconfig (mirrored networking), con copia de respaldo ----------
    Paso 'Configurando .wslconfig'
    if (Actualizar-WslConfig (Join-Path $env:USERPROFILE '.wslconfig')) {
        Write-Host '.wslconfig actualizado; se reinicia WSL.'
        Invoke-Wsl @('--shutdown')
    } else {
        Write-Host '.wslconfig ya estaba configurado.'
    }

    # ---------- 4. Distribucion Ubuntu 24.04 ----------
    if (-not (Existe-Distro)) {
        Paso 'Descargando Ubuntu 24.04 (rootfs)'
        # El disco de la distro contiene la clave ARI: solo el usuario actual, Administradores y SYSTEM.
        New-Item -ItemType Directory -Force $WslDir | Out-Null
        $yo = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        & icacls.exe $WslDir /inheritance:r /grant:r "*${yo}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
        if ($LASTEXITCODE -ne 0) { Fallar 'No se pudo proteger la carpeta de la distribucion.' }
        $base = 'https://cloud-images.ubuntu.com/wsl/releases/noble/current'
        $rootfs = Join-Path $env:TEMP 'omniguard-ubuntu-noble.rootfs.tar.gz'
        $nombre = 'ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz'
        $ProgressPreference = 'SilentlyContinue'
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri "$base/$nombre" -OutFile $rootfs -UseBasicParsing
        $sums = (Invoke-WebRequest -Uri "$base/SHA256SUMS" -UseBasicParsing).Content
        if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
        $esperado = ($sums -split "`n" | Where-Object { $_ -match [regex]::Escape($nombre) } | Select-Object -First 1) -replace '\s.*$', ''
        if (-not $esperado) { Fallar 'No se encontro el SHA256 de la imagen de Ubuntu.' }
        $real = (Get-FileHash $rootfs -Algorithm SHA256).Hash.ToLower()
        if ($real -ne $esperado.Trim().ToLower()) { Remove-Item $rootfs -Force; Fallar 'El SHA256 de la imagen de Ubuntu no coincide; descarga corrupta.' }
        Paso 'Importando la distribucion'
        Invoke-Wsl @('--import', $Distro, $WslDir, $rootfs, '--version', '2')
        if ($LASTEXITCODE -ne 0) { Fallar 'No se pudo importar la distribucion WSL (revise que la virtualizacion este activada en la BIOS/UEFI; en una maquina virtual, la virtualizacion anidada).' }
        Remove-Item $rootfs -Force
    }

    # ---------- 5. Asterisk + configuracion ----------
    Paso 'Instalando Asterisk (apt)'
    Invoke-Wsl @('-d', $Distro, '-u', 'root', '--', 'bash', '-c', 'export DEBIAN_FRONTEND=noninteractive; apt-get update -y && apt-get install -y asterisk openssl ca-certificates')
    if ($LASTEXITCODE -ne 0) { Fallar 'Fallo apt-get install asterisk.' }

    # Se conserva la clave ARI si la distro ya tiene una legible (el certificado tambien se conserva).
    $previa = Leer-AriConf (Leer-DeDistro '/etc/asterisk/ari.conf')
    if ($previa.Ok -and $previa.Usuario -eq 'omniguard') {
        $ariPass = $previa.Clave
        Write-Host 'Se conserva la clave ARI existente.'
    } else {
        $b = New-Object byte[] 36
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
        $ariPass = (([Convert]::ToBase64String($b)) -replace '[^A-Za-z0-9]', 'x').Substring(0, 40)
    }

    Paso 'Escribiendo la configuracion'
    $stage = Join-Path $env:TEMP 'omniguard-asterisk-conf'
    try {
        Nueva-CarpetaPrivada $stage
        foreach ($f in Get-ChildItem (Join-Path $Here 'config') -File) {
            $t = [IO.File]::ReadAllText($f.FullName).Replace('@@ARI_PASS@@', $ariPass.Replace(';', '\;')).Replace('@@LAN_CIDR@@', $LanCidr).Replace("`r`n", "`n")
            [IO.File]::WriteAllText((Join-Path $stage $f.Name), $t, (New-Object Text.UTF8Encoding($false)))
        }
        $stageWsl = ConvertTo-RutaWsl $stage
        $script = @"
set -e
mkdir -p /etc/asterisk/keys
for f in ari.conf extensions.conf http.conf modules.conf pjsip.conf rtp.conf sorcery.conf; do install -m 640 -o root -g asterisk "$stageWsl/`$f" /etc/asterisk/`$f; done
install -m 755 "$stageWsl/omniguard-asterisk.sh" /usr/local/bin/omniguard-asterisk.sh
if [ ! -f /etc/asterisk/keys/omniguard.crt ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout /etc/asterisk/keys/omniguard.key -out /etc/asterisk/keys/omniguard.crt -subj "/CN=OmniGuard Asterisk" -addext "subjectAltName=IP:$PublicHost,IP:127.0.0.1,DNS:localhost"
fi
chown -R asterisk:asterisk /etc/asterisk/keys; chmod 640 /etc/asterisk/keys/omniguard.key
# Si ya habia un Asterisk en marcha, que tome la configuracion nueva.
asterisk -rx 'core restart now' >/dev/null 2>&1 || true
"@
        $tmpSh = Join-Path $stage 'setup.sh'
        [IO.File]::WriteAllText($tmpSh, ($script -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding($false)))
        Invoke-Wsl @('-d', $Distro, '-u', 'root', '-e', 'bash', (ConvertTo-RutaWsl $tmpSh))
        if ($LASTEXITCODE -ne 0) { Fallar 'No se pudo escribir la configuracion de Asterisk.' }
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    }
    $fp = Leer-Huella
    if (-not $fp) { Fallar 'No se pudo leer la huella del certificado de Asterisk.' }

    Abrir-Firewall
    Registrar-TareaInicio
    Entregar-Config 'omniguard' $ariPass $fp
    Write-Host 'Asterisk instalado.' -ForegroundColor Green
}

# Agrega a modules.conf de la distro los noload que falten (reinicia Asterisk solo si cambio). Un fallo solo avisa.
function Actualizar-Modulos {
    Paso 'Modulos de Asterisk'
    $destino = '/usr/local/bin/omniguard-modulos.sh'
    Invoke-Wsl @('-d', $Distro, '-u', 'root', '-e', 'install', '-m', '755', (ConvertTo-RutaWsl (Join-Path $Here 'config\omniguard-modulos.sh')), $destino)
    if ($LASTEXITCODE -eq 0) { Invoke-Wsl @('-d', $Distro, '-u', 'root', '-e', 'sed', '-i', 's/\r$//', $destino) }
    if ($LASTEXITCODE -eq 0) { Invoke-Wsl @('-d', $Distro, '-u', 'root', '-e', 'bash', $destino, (ConvertTo-RutaWsl (Join-Path $Here 'config\modules.conf'))) }
    if ($LASTEXITCODE -ne 0) { Write-Host 'AVISO: no se pudo actualizar la lista de modulos de Asterisk; puede tardar mas en arrancar.' -ForegroundColor Yellow }
}

# Usa la distro que ya existe: no reinstala, no toca .wslconfig ni regenera clave o certificado.
function Integrar-Asterisk {
    Paso "Usando el Asterisk de la distribucion $Distro"
    if (-not (Existe-Distro)) { Fallar "No existe la distribucion $Distro para este usuario. Elija instalar Asterisk." }
    $ari = Leer-AriConf (Leer-DeDistro '/etc/asterisk/ari.conf')
    if (-not $ari.Ok) { Fallar "No se pudo leer la clave ARI: $($ari.Motivo)" }
    $fp = Leer-Huella
    if (-not $fp) { Fallar 'No se pudo leer el certificado /etc/asterisk/keys/omniguard.crt.' }

    # El script de arranque actual tolera que Asterisk ya este en marcha.
    $arranque = Join-Path $Here 'config\omniguard-asterisk.sh'
    Invoke-Wsl @('-d', $Distro, '-u', 'root', '-e', 'install', '-m', '755', (ConvertTo-RutaWsl $arranque), '/usr/local/bin/omniguard-asterisk.sh')
    if ($LASTEXITCODE -ne 0) { Fallar 'No se pudo actualizar el script de arranque de Asterisk.' }
    Invoke-Wsl @('-d', $Distro, '-u', 'root', '-e', 'sed', '-i', 's/\r$//', '/usr/local/bin/omniguard-asterisk.sh')

    Actualizar-Modulos

    Abrir-Firewall
    Registrar-TareaInicio
    Entregar-Config $ari.Usuario $ari.Clave $fp
    Write-Host 'Asterisk conectado con OmniGuard.' -ForegroundColor Green
}

if ($Uninstall) {
    Paso 'Desinstalando Asterisk (WSL) de OmniGuard'
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TareaContinuar -Confirm:$false -ErrorAction SilentlyContinue
    $ErrorActionPreference = 'Continue'
    & wsl.exe --terminate $Distro 2>$null | Out-Null
    & wsl.exe --unregister $Distro 2>$null | Out-Null
    $ErrorActionPreference = 'Stop'
    Quitar-Firewall
    if (Test-Path $WslDir) { Remove-Item $WslDir -Recurse -Force }
    Write-Host 'Listo. Se conservaron la configuracion de OmniGuard y los audios en ' $DataDir
    exit 0
}

$codigo = 1
try {
    # ---------- 1. Direccion IP de la LAN ----------
    if (-not $PublicHost) {
        $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' -and $_.PrefixOrigin -ne 'WellKnown' } |
            Sort-Object -Property InterfaceMetric | Select-Object -First 1
        if (-not $ip) { Fallar 'No se pudo detectar la IP de la LAN. Use -PublicHost <ip>.' }
        $PublicHost = $ip.IPAddress
    }
    if ($PublicHost -notmatch '^[A-Za-z0-9.\-]{1,253}$') { Fallar 'PublicHost no es una IP o un nombre valido.' }
    $octetos = $PublicHost.Split('.')
    $LanCidr = if ($octetos.Count -eq 4) { "{0}.{1}.{2}.0/255.255.255.0" -f $octetos[0], $octetos[1], $octetos[2] } else { '192.168.0.0/255.255.0.0' }
    Write-Host "IP publica para los telefonos: $PublicHost (red $LanCidr)"

    if ($SoloIntegrar) { Integrar-Asterisk } else { Instalar-Asterisk }
    $codigo = 0
} catch {
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
} finally {
    if ($Continuar) {
        Unregister-ScheduledTask -TaskName $TareaContinuar -Confirm:$false -ErrorAction SilentlyContinue
        Read-Host 'Presione Enter para cerrar esta ventana' | Out-Null
    }
}
exit $codigo
