# OmniGuard - gestion del servidor empaquetado (servicios, datos, firewall).
# Lo ejecuta el instalador (NSIS) y puede usarse a mano desde una consola de administrador:
#   powershell -ExecutionPolicy Bypass -File omnicontrol-servidor.ps1 -Accion Instalar|Iniciar|Detener|Liberar|Desinstalar|Estado|CodigoInicial|Restaurar|RestablecerSegundoFactor
#
# Acciones:
#   Instalar    Crea datos/logs/config con permisos, junction de datos, genera mediamtx.yml (con las IP LAN),
#               registra y arranca los servicios OmniControlServer y OmniControlMediaMTX (nombres internos), abre el firewall
#               e instala en este equipo la autoridad certificadora de OmniGuard (HTTPS).
#               Puertos: 80 (HTTP) y 443 (HTTPS; si esta ocupado, 3443). El 3000 (-Puerto) queda por compatibilidad.
#   Iniciar     Arranca ambos servicios.
#   Detener     Detiene ambos servicios (no los quita).
#   Liberar     Detiene los servicios y quita la junction de datos (previo a reemplazar archivos al actualizar).
#   Desinstalar Quita servicios, reglas de firewall, la autoridad certificadora instalada, junction, config y logs. Con -BorrarDatos tambien los datos.
#   Estado      Muestra el estado de los servicios.
#   CodigoInicial  Recuerda como es el primer ingreso de admin (contrasena en blanco).
#   Restaurar   -Archivo <ruta .ogbak o .db>: detiene los servicios, restaura el respaldo (pide la contrasena) y los
#               vuelve a arrancar.
#   RestablecerSegundoFactor -Usuario <u>: quita el segundo factor de un usuario (perdio el telefono y los codigos).
#   ConfigurarTelefonia  -Modo existente|otro|instalar -HostPublico <ip> [-ArchivoDatos <ruta>]. Un fallo es solo un
#               aviso: salida 0 correcto, 6 la cuenta no es la de la sesion, 7 no se pudo configurar, 10 falta reiniciar.
#   ProbarTelefonia  -ArchivoDatos <ruta>: salida 0 correcto, 3 contrasena rechazada, 4 no responde, 5 no es ARI.
#   InfoTelefonia    Escribe la IP LAN; salida 0 si la cuenta es la de la sesion abierta, 6 si no.
#   -ArchivoMotivo <ruta>: ConfigurarTelefonia deja ahi, en una linea ASCII, por que no se configuro.
#   -ArchivoDatos: lineas clave=valor (url, usuario, clave); se borra siempre al terminar.
#   Instalar -Modulos "alarms,access" (o "none"): guarda data\modulos.json antes de arrancar el servicio.
# Solo ASCII: Windows PowerShell 5.1 lee los .ps1 sin BOM como ANSI.
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Instalar', 'Iniciar', 'Detener', 'Liberar', 'Desinstalar', 'Estado', 'CodigoInicial', 'Restaurar', 'RestablecerSegundoFactor', 'ConfigurarTelefonia', 'ProbarTelefonia', 'InfoTelefonia')]
    [string]$Accion,
    [string]$Modulos,
    [ValidateSet('existente', 'otro', 'instalar')]
    [string]$Modo,
    [string]$HostPublico,
    [string]$ArchivoDatos,
    [string]$ArchivoMotivo,
    [int]$Puerto = 3000,
    [int]$PuertoHttp = 80,
    [int]$PuertoHttps = 443,
    [int]$PuertoHttpsAlternativo = 3443,
    [string]$Archivo,
    [string]$Usuario,
    [switch]$SinInicio,
    [switch]$BorrarDatos
)

$ErrorActionPreference = 'Stop'

$Raiz     = $PSScriptRoot                                   # ...\resources\server
$NodeExe  = Join-Path $Raiz 'node\node.exe'
$AppDir   = Join-Path $Raiz 'app\server'
$MtxExe   = Join-Path $Raiz 'mediamtx\mediamtx.exe'
$WinswSrc = Join-Path $Raiz 'winsw\WinSW.NET461.exe'
$SvcDir   = Join-Path $Raiz 'winsw'
$Plantilla = Join-Path $Raiz 'mediamtx.yml.tpl'

$Base     = Join-Path $env:ProgramData 'OmniControl'
$DataDir  = Join-Path $Base 'data'
$LogsDir  = Join-Path $Base 'logs'
$CfgDir   = Join-Path $Base 'config'
$DataLink = Join-Path $AppDir 'data'                        # junction -> $DataDir (config.js usa <server>\data)
$InfoFile = Join-Path $Base 'install-info.txt'
$CaHuellas = Join-Path $Base 'ca-omniguard.txt'              # huellas de las CA instaladas por este equipo
$PuertosFile = Join-Path $DataDir 'puertos.json'             # puertos reales, lo escribe el servidor

$SvcServer = 'OmniControlServer'
$SvcMtx    = 'OmniControlMediaMTX'

function Info($m) { Write-Host "[OmniGuard] $m" }
function Fallar($m) { Write-Host "[OmniGuard] ERROR: $m" -ForegroundColor Red; exit 1 }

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

function Quitar-Junction {
    if (Test-Path -LiteralPath $DataLink) {
        $it = Get-Item -LiteralPath $DataLink -Force
        if ($it.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            & cmd.exe /c rmdir "`"$DataLink`"" | Out-Null      # solo quita el enlace, no el destino
        } elseif ((Get-ChildItem -LiteralPath $DataLink -Force | Measure-Object).Count -eq 0) {
            Remove-Item -LiteralPath $DataLink -Force
        } else {
            Fallar "$DataLink es una carpeta real con contenido; no se toca."
        }
    }
}

# Reglas de firewall: nombre, protocolo, puerto
function Reglas-Firewall {
    return @(
        @{ N = 'OmniGuard Web (TCP)';           P = 'TCP'; Port = "$Puerto" },
        @{ N = 'OmniGuard Web HTTP (TCP)';      P = 'TCP'; Port = "$PuertoHttp" },
        @{ N = 'OmniGuard Web HTTPS (TCP)';     P = 'TCP'; Port = "$PuertoHttps" },
        @{ N = 'OmniGuard Web HTTPS alternativo (TCP)'; P = 'TCP'; Port = "$PuertoHttpsAlternativo" },
        @{ N = 'OmniGuard MQTT (TCP 1883)';     P = 'TCP'; Port = '1883' },
        @{ N = 'OmniGuard MQTT WS (TCP 8883)';  P = 'TCP'; Port = '8883' },
        @{ N = 'OmniGuard Video WebRTC (TCP 8889)'; P = 'TCP'; Port = '8889' },
        @{ N = 'OmniGuard Video ICE (UDP 8189)'; P = 'UDP'; Port = '8189' },
        @{ N = 'OmniGuard Video ICE (TCP 8189)'; P = 'TCP'; Port = '8189' }
    )
}

# Nombres de reglas propias en la salida de netsh. Las de telefonia ("OmniGuard Asterisk ...") solo si se piden.
function Filtrar-ReglasOmni($lineas, [bool]$incluirAsterisk) {
    $nombres = @()
    foreach ($l in $lineas) {
        $m = [regex]::Match([string]$l, '^\s*(Nombre de regla|Rule Name)\s*:\s*(Omni(?:Control|Guard) .+?)\s*$')
        if (-not $m.Success) { continue }
        $n = $m.Groups[2].Value
        if (-not $incluirAsterisk -and $n -like 'OmniGuard Asterisk*') { continue }
        $nombres += $n
    }
    return @($nombres | Sort-Object -Unique)
}

# Devuelve los nombres quitados.
function Quitar-Firewall([switch]$IncluirAsterisk) {
    # Quita por prefijo (OmniGuard u OmniControl de versiones anteriores), incluso reglas con otro puerto web.
    $nombres = @(Filtrar-ReglasOmni (& netsh.exe advfirewall firewall show rule name=all dir=in 2>$null) ([bool]$IncluirAsterisk))
    foreach ($n in $nombres) { & netsh.exe advfirewall firewall delete rule name="$n" | Out-Null }
    foreach ($r in (Reglas-Firewall)) { & netsh.exe advfirewall firewall delete rule name="$($r.N)" 2>$null | Out-Null }
    return $nombres
}

# Opcionales activos a partir de "alarms,access" (o "none"): solo claves conocidas.
function Convertir-ListaModulos([string]$texto) {
    $conocidos = @('alarms', 'automations', 'access', 'credentials', 'reports', 'telephony')
    $pedidos = @($texto -split '[,;\s]+' | ForEach-Object { $_.ToLowerInvariant() })
    return , @($conocidos | Where-Object { $pedidos -contains $_ })
}

function Json-Modulos([string]$texto) {
    return ([ordered]@{ modules = [string[]](Convertir-ListaModulos $texto) } | ConvertTo-Json -Compress)
}

function Es-Ipv4([string]$t) {
    $ip = $null
    return ($t -match '^(\d{1,3}\.){3}\d{1,3}$' -and [Net.IPAddress]::TryParse($t, [ref]$ip))
}

# Lineas clave=valor: el valor es todo lo que sigue al primer "=".
function Leer-ArchivoDatos([string]$ruta) {
    $d = @{}
    foreach ($l in [IO.File]::ReadAllLines($ruta)) {
        $i = $l.IndexOf('=')
        if ($i -gt 0) { $d[$l.Substring(0, $i).Trim()] = $l.Substring($i + 1) }
    }
    return $d
}

# Prueba una interfaz ARI: 0 correcta, 3 credenciales rechazadas, 4 no responde, 5 la respuesta no es ARI.
function Probar-Ari([string]$url, [string]$usuarioAri, [string]$clave, [int]$espera = 6000) {
    $uri = $null
    if (-not [Uri]::TryCreate($url.Trim().TrimEnd('/') + '/ari/asterisk/info', [UriKind]::Absolute, [ref]$uri) -or @('http', 'https') -notcontains $uri.Scheme) { return 4 }
    try {
        $req = [Net.HttpWebRequest]::Create($uri)
        $req.Timeout = $espera
        $req.ReadWriteTimeout = $espera
        $req.Proxy = $null
        $req.AllowAutoRedirect = $false
        $req.Headers['Authorization'] = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${usuarioAri}:$clave"))
        $res = $req.GetResponse()
        try {
            if ([int]$res.StatusCode -ne 200) { return 5 }
            $cuerpo = (New-Object IO.StreamReader($res.GetResponseStream())).ReadToEnd()
        } finally { $res.Close() }
    } catch {
        $e = $_.Exception
        while ($e -and $e -isnot [Net.WebException]) { $e = $e.InnerException }
        if (-not $e) { return 4 }
        if ($e.Response) {
            $estado = [int]$e.Response.StatusCode
            $e.Response.Close()
            if ($estado -eq 401 -or $estado -eq 403) { return 3 }
            return 5
        }
        if ($e.Status -eq [Net.WebExceptionStatus]::ServerProtocolViolation) { return 5 }
        return 4
    }
    try {
        $j = $cuerpo | ConvertFrom-Json
        if ($j.build -or $j.system -or $j.config -or $j.status) { return 0 }
    } catch { }
    return 5
}

# La distro de WSL y su tarea de inicio son por usuario: la cuenta elevada debe ser la de la sesion abierta.
function Es-CuentaDeSesion {
    $yo = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $sesion = [Diagnostics.Process]::GetCurrentProcess().SessionId
    try {
        $duenos = @(Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND SessionId=$sesion" |
            ForEach-Object { (Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid } | Where-Object { $_ })
        if ($duenos.Count -gt 0) { return ($duenos -contains $yo) }
        $nombre = (Get-CimInstance Win32_ComputerSystem).UserName
        if ($nombre) { return ((New-Object Security.Principal.NTAccount($nombre)).Translate([Security.Principal.SecurityIdentifier]).Value -eq $yo) }
    } catch { }
    return $false
}

# Modos "otro" (escribe la configuracion) y "existente"/"instalar" (lo hace install-asterisk-wsl.ps1).
# Guarda por que no se configuro la telefonia: el instalador se lo muestra al usuario y queda en el registro.
$script:MotivoTelefonia = ''
function Sin-Telefonia([string]$motivo) {
    $script:MotivoTelefonia = $motivo
    Info $motivo
    return 7
}
function Registrar-MotivoTelefonia([int]$codigo) {
    if ($codigo -ne 7 -or -not $script:MotivoTelefonia) { return }
    $linea = ($script:MotivoTelefonia -replace '[^\x20-\x7E]', '?')
    try {
        if ($ArchivoMotivo) { [IO.File]::WriteAllText($ArchivoMotivo, $linea, [Text.Encoding]::ASCII) }
        $logs = Join-Path $Base 'logs'
        if (Test-Path -LiteralPath $logs) { [IO.File]::AppendAllText((Join-Path $logs 'telefonia-instalador.log'), "$(Get-Date -Format 's') $linea`r`n", [Text.Encoding]::ASCII) }
    } catch { Info 'No se pudo guardar el motivo.' }
}

function Configurar-Telefonia {
    $carpeta = Join-Path $Raiz 'tools\asterisk'
    . (Join-Path $carpeta 'omniguard-telefonia.ps1')
    if (-not $Modo) { return (Sin-Telefonia 'Falta -Modo existente|otro|instalar.') }
    $ip = $HostPublico
    if (-not $ip) { $ip = (Obtener-IpsLan).Principal }
    if (-not (Es-Ipv4 $ip)) { return (Sin-Telefonia 'La IP del servidor para los intercomunicadores no es valida.') }

    if ($Modo -eq 'otro') {
        if (-not $ArchivoDatos -or -not (Test-Path -LiteralPath $ArchivoDatos)) { return (Sin-Telefonia 'Faltan los datos de conexion.') }
        $d = Leer-ArchivoDatos $ArchivoDatos
        if (-not $d['url'] -or -not $d['usuario'] -or -not $d['clave']) { return (Sin-Telefonia 'Datos de conexion incompletos.') }
        # Los intercomunicadores se registran en Asterisk: si esta en otro equipo, la direccion es la de ese equipo.
        $hostAri = ([uri]$d['url'].Trim()).DnsSafeHost
        if ($hostAri -and $hostAri -ne 'localhost' -and $hostAri -notmatch '^127\.' -and $hostAri -ne '::1') { $ip = $hostAri }
        $cfg = New-ConfigTelefonia -Url $d['url'].Trim().TrimEnd('/') -Usuario $d['usuario'].Trim() -Clave $d['clave'] -HostPublico $ip
        Escribir-ConfigTelefonia $Base $cfg
        if (Reiniciar-ServidorOmniGuard) { Info 'Servidor reiniciado para importar la telefonia.' }
        Info 'Telefonia configurada.'
        return 0
    }

    if (-not (Es-CuentaDeSesion)) {
        Info 'La cuenta con permisos de administrador no es la de la sesion abierta: Asterisk quedaria en otra cuenta. No se configura.'
        return 6
    }
    $inst = Join-Path $carpeta 'install-asterisk-wsl.ps1'
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $extra = @()
    if ($Modo -eq 'existente') { $extra = @('-SoloIntegrar') }
    $ErrorActionPreference = 'Continue'
    & $ps -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $inst -PublicHost $ip -DataDir $Base @extra | ForEach-Object {
        if ("$_" -match '^ERROR: (.+)$') { $script:MotivoTelefonia = $Matches[1].Trim() }
        Write-Host "$_"
    }
    $codigo = $LASTEXITCODE
    if ($codigo -eq 0 -or $codigo -eq 10) { return $codigo }
    return 7
}

function Abrir-RaizEquipo {
    $st = New-Object Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
    $st.Open('ReadWrite')
    return $st
}

# Quita de las raices de confianza SOLO las CA cuya huella guardo este equipo (nunca por coincidencia de nombre).
function Quitar-CA([string]$conservar) {
    if (-not (Test-Path -LiteralPath $CaHuellas)) { return }
    try {
        $st = Abrir-RaizEquipo
        foreach ($h in @(Get-Content -LiteralPath $CaHuellas | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^[0-9A-Fa-f]{40}$' })) {
            if ($h -eq $conservar) { continue }
            foreach ($c in @($st.Certificates.Find('FindByThumbprint', $h, $false))) { $st.Remove($c); Info 'CA anterior de OmniGuard quitada.' }
        }
        $st.Close()
        if (-not $conservar) { Remove-Item -LiteralPath $CaHuellas -Force }
    } catch { Info "AVISO: no se pudo quitar la CA anterior: $($_.Exception.Message)" }
}

# Instala <datos>\tls\ca.crt como raiz de confianza del equipo. Un fallo solo avisa.
function Importar-CA {
    $archivo = Join-Path $DataDir 'tls\ca.crt'
    if (-not (Test-Path -LiteralPath $archivo)) { Info 'AVISO: no hay certificado de la CA (HTTPS no se inicio).'; return }
    try {
        $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($archivo)
        # Solo la CA propia, con restricciones de nombre (no sirve para sitios de Internet).
        $restringida = @($cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.30' -and $_.Critical }).Count -eq 1
        if (-not $restringida -or $cert.Subject -notmatch 'CN=OmniGuard CA ') { Info 'AVISO: el certificado de la CA no es el esperado; no se instala.'; return }
        Quitar-CA $cert.Thumbprint
        $st = Abrir-RaizEquipo
        $st.Add($cert)
        $st.Close()
        [IO.File]::WriteAllText($CaHuellas, $cert.Thumbprint + "`r`n", (New-Object Text.UTF8Encoding($false)))
        Info 'Autoridad certificadora de OmniGuard instalada en este equipo.'
    } catch { Info "AVISO: no se pudo instalar la CA: $($_.Exception.Message)" }
}

# Puertos que el servidor abrio de verdad (null si no alcanzo a informarlos).
function Esperar-Puertos {
    $limite = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $limite) {
        if (Test-Path -LiteralPath $PuertosFile) {
            try { return (Get-Content -LiteralPath $PuertosFile -Raw | ConvertFrom-Json) } catch { }
        }
        Start-Sleep -Milliseconds 800
    }
    return $null
}

function Obtener-IpsLan {
    $ips = @()
    $principal = ''
    try {
        $s = New-Object Net.Sockets.Socket([Net.Sockets.AddressFamily]::InterNetwork, [Net.Sockets.SocketType]::Dgram, [Net.Sockets.ProtocolType]::Udp)
        $s.Connect('8.8.8.8', 53)                               # no envia nada: solo elige la interfaz de salida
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
    # Cuenta de servicio de minimo privilegio (sin contrasena): NT AUTHORITY\LocalService
    & sc.exe config $id obj= "NT AUTHORITY\LocalService" | Out-Null
    if ($LASTEXITCODE -ne 0) { Fallar "No se pudo asignar LocalService a $id." }
}

function Esperar-Web {
    $limite = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $limite) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Puerto/" -TimeoutSec 3
            if ($r.StatusCode -lt 500) { return $true }
        } catch {
            if ($_.Exception.Response) { return $true }
        }
        Start-Sleep -Milliseconds 800
    }
    return $false
}

switch ($Accion) {

    'Estado' {
        foreach ($n in @($SvcServer, $SvcMtx)) {
            $s = Get-Service -Name $n -ErrorAction SilentlyContinue
            if ($s) { Info "$n : $($s.Status)" } else { Info "$n : no instalado" }
        }
    }

    'CodigoInicial' {
        Info 'Primer ingreso: usuario admin con contrasena en blanco; se pedira cambiarla al entrar.'
    }

    'Restaurar' {
        if (-not $Archivo) { Fallar 'Indique el archivo: -Accion Restaurar -Archivo <ruta>' }
        if (-not (Test-Path -LiteralPath $Archivo)) { Fallar "No existe el archivo $Archivo" }
        $ruta = (Resolve-Path -LiteralPath $Archivo).ProviderPath
        $cli = Join-Path $AppDir 'src\cli\restaurar.js'
        foreach ($f in @($NodeExe, $cli)) { if (-not (Test-Path -LiteralPath $f)) { Fallar "Falta un archivo del servidor empaquetado: $f" } }
        $codigo = 1
        try {
            Detener-Servicio $SvcServer
            Detener-Servicio $SvcMtx
            Remove-Item -LiteralPath $PuertosFile -Force -ErrorAction SilentlyContinue
            $env:DB_FILE = Join-Path $DataDir 'omnicontrol.db'
            $ErrorActionPreference = 'Continue'
            & $NodeExe $cli $ruta --data-dir $DataDir --port $Puerto
            $codigo = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = 'Stop'
            foreach ($n in @($SvcMtx, $SvcServer)) {
                if (Existe-Servicio $n) { & sc.exe start $n | Out-Null }
            }
            Info 'Servicios arrancados.'
        }
        if ($codigo -ne 0) { Fallar "La restauracion no se completo (codigo $codigo)." }
        # El respaldo trae sus certificados: se vuelve a confiar en la CA restaurada.
        if (Esperar-Puertos) { Importar-CA }
    }

    'RestablecerSegundoFactor' {
        if (-not $Usuario) { Fallar 'Indique el usuario: -Accion RestablecerSegundoFactor -Usuario <usuario>' }
        $cli = Join-Path $AppDir 'src\cli\segundo-factor.js'
        foreach ($f in @($NodeExe, $cli)) { if (-not (Test-Path -LiteralPath $f)) { Fallar "Falta un archivo del servidor empaquetado: $f" } }
        $ErrorActionPreference = 'Continue'
        & $NodeExe $cli $Usuario --data-dir $DataDir
        $codigo = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        if ($codigo -ne 0) { Fallar "No se pudo restablecer el segundo factor (codigo $codigo)." }
    }

    'Detener' {
        Detener-Servicio $SvcServer
        Detener-Servicio $SvcMtx
    }

    'Liberar' {
        Detener-Servicio $SvcServer
        Detener-Servicio $SvcMtx
        Quitar-Junction
    }

    'Iniciar' {
        foreach ($n in @($SvcMtx, $SvcServer)) {
            if (Existe-Servicio $n) { & sc.exe start $n | Out-Null }
        }
    }

    'InfoTelefonia' {
        Write-Output (Obtener-IpsLan).Principal
        if (Es-CuentaDeSesion) { exit 0 }
        exit 6
    }

    'ProbarTelefonia' {
        $codigo = 4
        try {
            if ($ArchivoDatos) {
                $d = Leer-ArchivoDatos $ArchivoDatos
                $codigo = Probar-Ari ([string]$d['url']) ([string]$d['usuario']) ([string]$d['clave'])
            }
        } catch {
            Info 'No se pudo probar la conexion.'
        } finally {
            if ($ArchivoDatos) { Remove-Item -LiteralPath $ArchivoDatos -Force -ErrorAction SilentlyContinue }
        }
        exit $codigo
    }

    'ConfigurarTelefonia' {
        $codigo = 7
        try {
            $codigo = Configurar-Telefonia
        } catch {
            $codigo = Sin-Telefonia "No se pudo configurar la telefonia: $($_.Exception.Message)"
        } finally {
            Registrar-MotivoTelefonia $codigo
            if ($ArchivoDatos) { Remove-Item -LiteralPath $ArchivoDatos -Force -ErrorAction SilentlyContinue }
        }
        if ($codigo -eq 7) { Write-Host '[OmniGuard] AVISO: la telefonia NO quedo configurada. El resto de OmniGuard esta instalado; puede reintentar o configurarla desde la pagina Telefonia.' -ForegroundColor Yellow }
        exit $codigo
    }

    'Desinstalar' {
        Quitar-Servicio $SvcServer
        Quitar-Servicio $SvcMtx
        $reglas = @(Quitar-Firewall -IncluirAsterisk)
        # Telefonia: solo las tareas creadas por OmniGuard; la distro de WSL (con su configuracion) se conserva.
        $habiaTelefonia = [bool]($reglas -like 'OmniGuard Asterisk*')
        foreach ($t in @('OmniGuard Asterisk (WSL)', 'OmniGuard Asterisk (continuar)')) {
            if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) {
                Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue
                Unregister-ScheduledTask -TaskName $t -Confirm:$false -ErrorAction SilentlyContinue
                Info "Tarea programada quitada: $t"
                $habiaTelefonia = $true
            }
        }
        if ($habiaTelefonia) { Info 'AVISO: la distribucion de WSL OmniGuard-Asterisk NO se elimina. Para quitarla, con la cuenta que la instalo: wsl --unregister OmniGuard-Asterisk' }
        Quitar-CA ''
        Quitar-Junction
        if ($BorrarDatos) {
            if (Test-Path -LiteralPath $Base) {
                # El disco de la distro de WSL no se toca: sigue registrada (borrarlo la dejaria rota).
                Get-ChildItem -LiteralPath $Base -Force | Where-Object { $_.Name -ne 'asterisk-wsl' } | Remove-Item -Recurse -Force
                if (-not (Get-ChildItem -LiteralPath $Base -Force)) { Remove-Item -LiteralPath $Base -Force }
                Info "Datos eliminados: $Base"
            }
        } else {
            foreach ($d in @($CfgDir, $LogsDir)) { if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force } }
            Remove-Item -LiteralPath $InfoFile -Force -ErrorAction SilentlyContinue
            Info "Datos conservados en $DataDir"
        }
    }

    'Instalar' {
        foreach ($f in @($NodeExe, (Join-Path $AppDir 'src\index.js'), $MtxExe, $WinswSrc, $Plantilla)) {
            if (-not (Test-Path -LiteralPath $f)) { Fallar "Falta un archivo del servidor empaquetado: $f" }
        }

        # 1) Reinstalacion limpia: parar y quitar servicios previos (pueden apuntar a binarios ya reemplazados)
        Quitar-Servicio $SvcServer
        Quitar-Servicio $SvcMtx
        Quitar-Junction

        # 2) Carpetas y permisos: SYSTEM y Administradores control total; LocalService (cuenta de los servicios) modificar
        foreach ($d in @($Base, $DataDir, $LogsDir, $CfgDir)) { New-Item -ItemType Directory -Force $d | Out-Null }
        & icacls.exe $DataDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
        if ($LASTEXITCODE -ne 0) { Fallar 'icacls fallo en la carpeta de datos.' }
        & icacls.exe $LogsDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
        & icacls.exe $CfgDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' | Out-Null

        # Audios de telefonia: fuera de data para que Asterisk (usuario normal, via WSL) pueda leerlos
        $SonidosDir = Join-Path $Base 'sip-sounds'
        New-Item -ItemType Directory -Force $SonidosDir | Out-Null
        & icacls.exe $SonidosDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
        if ($LASTEXITCODE -ne 0) { Fallar 'icacls fallo en la carpeta de audios.' }

        # Modulos elegidos en el instalador (solo si se indicaron); el servidor los importa al arrancar
        if ($PSBoundParameters.ContainsKey('Modulos')) {
            [IO.File]::WriteAllText((Join-Path $DataDir 'modulos.json'), (Json-Modulos $Modulos), (New-Object Text.UTF8Encoding($false)))
        }

        # 3) Junction: el servidor guarda .secret/licencia en <server>\data; se redirige a ProgramData
        & cmd.exe /c mklink /J "`"$DataLink`"" "`"$DataDir`"" | Out-Null
        if (-not (Test-Path -LiteralPath $DataLink)) { Fallar 'No se pudo crear la junction de datos.' }

        # 4) IP LAN y mediamtx.yml
        $lan = Obtener-IpsLan
        $hosts = @($lan.Todas)
        if ($lan.Principal -and ($hosts -notcontains $lan.Principal)) { $hosts = @($lan.Principal) + $hosts }
        $hosts += '127.0.0.1'
        $hostsTxt = ($hosts | ForEach-Object { '"' + $_ + '"' }) -join ', '
        $yml = (Get-Content -LiteralPath $Plantilla -Raw).Replace('__HTTP_PORT__', "$Puerto").Replace('__LAN_HOSTS__', $hostsTxt).Replace('__RECORD_DIR__', ((Join-Path $DataDir 'recordings') -replace '\\','/'))
        $ymlOut = Join-Path $CfgDir 'mediamtx.yml'
        [IO.File]::WriteAllText($ymlOut, $yml, (New-Object Text.UTF8Encoding($false)))

        # 5) Definicion de servicios (WinSW)
        $envServer = [ordered]@{
            NODE_ENV     = 'production'
            PORT         = "$Puerto"
            HTTP_PORT    = "$PuertoHttp"
            HTTPS_PORT   = "$PuertoHttps"
            HTTPS_FALLBACK_PORT = "$PuertoHttpsAlternativo"
            MQTT_PORT    = '1883'
            MQTT_WS_PORT = '8883'
            DB_FILE      = (Join-Path $DataDir 'omnicontrol.db')
            MEDIAMTX_API = 'http://127.0.0.1:9997'
            OMNICONTROL_SIP_SOUNDS = $SonidosDir
        }
        $wS = Escribir-XmlServicio $SvcServer 'OmniGuard Servidor' 'Servidor OmniGuard (API, consola web, MQTT).' `
            $NodeExe 'src\index.js' $AppDir $envServer
        $wM = Escribir-XmlServicio $SvcMtx 'OmniGuard MediaMTX' 'Servidor de video MediaMTX para OmniGuard.' `
            $MtxExe ('"' + $ymlOut + '"') (Split-Path $MtxExe) ([ordered]@{})
        Registrar-Servicio $wM $SvcMtx
        Registrar-Servicio $wS $SvcServer
        Info 'Servicios registrados (inicio automatico, reinicio ante fallo, cuenta LocalService).'

        # 6) Firewall (perfiles privado y dominio); las reglas de telefonia se conservan
        Quitar-Firewall | Out-Null
        foreach ($r in (Reglas-Firewall)) {
            & netsh.exe advfirewall firewall add rule name="$($r.N)" dir=in action=allow protocol=$($r.P) localport=$($r.Port) profile=private,domain | Out-Null
            if ($LASTEXITCODE -ne 0) { Fallar "No se pudo crear la regla de firewall $($r.N)." }
        }
        Info 'Reglas de firewall creadas (perfiles privado y dominio).'

        # 7) Inicio y comprobacion
        $ok = $true
        $puertos = $null
        if (-not $SinInicio) {
            Remove-Item -LiteralPath $PuertosFile -Force -ErrorAction SilentlyContinue
            & sc.exe start $SvcMtx | Out-Null
            & sc.exe start $SvcServer | Out-Null
            $ok = Esperar-Web
            if ($ok) { Info 'El servidor responde.' } else { Write-Host '[OmniGuard] AVISO: el servidor no respondio en 45 s. Revise C:\ProgramData\OmniControl\logs.' -ForegroundColor Yellow }
            if ($ok) { $puertos = Esperar-Puertos }
            if ($puertos -and $puertos.https) { Importar-CA }
        }

        $ipTxt = if ($lan.Principal) { $lan.Principal } else { '127.0.0.1' }
        # Direcciones reales (sin puerto si es el estandar). Lineas: IP, HTTP local, HTTP red, HTTPS (vacia si no hay).
        $sufijo = if ($puertos -and $puertos.http) { if ($puertos.http -eq 80) { '' } else { ":$($puertos.http)" } } else { ":$Puerto" }
        $urlLocal = "http://localhost$sufijo"
        $urlRed = "http://${ipTxt}$sufijo"
        $urlSegura = ''
        if ($puertos -and $puertos.https) { $urlSegura = if ($puertos.https -eq 443) { "https://$ipTxt" } else { "https://${ipTxt}:$($puertos.https)" } }
        [IO.File]::WriteAllText($InfoFile, ($ipTxt + "`r`n" + "$urlLocal`r`n" + "$urlRed`r`n" + "$urlSegura`r`n"), (New-Object Text.UTF8Encoding($false)))
        Info "Consola web: $urlLocal  |  $urlRed"
        if ($urlSegura) { Info "Direccion segura: $urlSegura" }
        if ($puertos -and $puertos.https -and $puertos.https -ne $PuertoHttps) { Info "AVISO: el puerto $PuertoHttps esta ocupado por otro programa (no se toca); HTTPS usa el $($puertos.https)." }
        if ($puertos -and -not $puertos.http) { Info "AVISO: el puerto $PuertoHttp esta ocupado por otro programa (no se toca); HTTP usa el $Puerto." }
        Info "IP LAN: $ipTxt"
        Info "Datos: $DataDir  |  Logs: $LogsDir"
        if (-not $ok) { exit 2 }
    }
}
exit 0
