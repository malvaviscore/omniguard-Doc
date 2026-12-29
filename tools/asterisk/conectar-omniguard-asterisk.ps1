# OmniGuard - conecta el servidor OmniGuard de este Windows con un Asterisk que esta en OTRO equipo.
#   powershell -ExecutionPolicy Bypass -File conectar-omniguard-asterisk.ps1 -Asterisk 10.9.2.50
# Antes, en el servidor Asterisk: preparar-asterisk-existente.sh (muestra los datos que se piden aca).
# Pide la contrasena ARI en pantalla (no va en la linea de comandos), prueba la conexion y solo si funciona la guarda en
# OmniGuard y reinicia su servicio. No instala nada. Ejecutar como Administrador.
# Codigos de salida: 0 correcto, 1 error (no se cambio nada), 2 guardado pero OmniGuard todavia no se conecto.
# Solo ASCII (Windows PowerShell 5.1).
param(
    [Parameter(Mandatory = $true)][string]$Asterisk,
    [string]$Usuario = 'omniguard',
    [int]$PuertoAri = 8088,
    [int]$PuertoSip = 5060,
    [int]$PuertoWss = 8089,
    [string]$UrlAri = '',
    [string]$Funciones = '',
    [string]$Datos = (Join-Path $env:ProgramData 'OmniControl')
)
$ErrorActionPreference = 'Stop'
function Fallar($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }
function Bien($m) { Write-Host "  OK  $m" -ForegroundColor Green }

$ip = $null
if (-not ([Net.IPAddress]::TryParse($Asterisk, [ref]$ip)) -or $Asterisk -notmatch '^\d+\.\d+\.\d+\.\d+$') { Fallar 'La IP de Asterisk no es valida (ejemplo: -Asterisk 10.9.2.50).' }
if (-not $UrlAri) { $UrlAri = "http://${Asterisk}:$PuertoAri" }
$UrlAri = $UrlAri.TrimEnd('/')

$yo = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $Funciones -and -not $yo.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Fallar 'Abri PowerShell como Administrador.' }
if (-not $Funciones) { $Funciones = Join-Path $env:ProgramFiles 'OmniGuard\resources\server\tools\asterisk\omniguard-telefonia.ps1' }
if (-not (Test-Path -LiteralPath $Funciones)) { Fallar 'No se encontro OmniGuard Servidor (1.25.0 o superior) en este equipo.' }
. $Funciones
if (-not (Test-Path -LiteralPath (Join-Path $Datos 'data'))) { Fallar 'No se encontraron los datos del servidor OmniGuard en este equipo.' }

$segura = Read-Host "Contrasena ARI del usuario '$Usuario'" -AsSecureString
$clave = (New-Object Net.NetworkCredential('', $segura)).Password
if (-not $clave) { Fallar 'Falta la contrasena.' }
$cabeceras = @{ Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${Usuario}:$clave")) }

# Codigo HTTP (0 si no hay conexion) y cuerpo.
function Pedir-Ari([string]$metodo, [string]$ruta, [string]$cuerpo) {
    $p = @{ Uri = "$UrlAri/ari$ruta"; Method = $metodo; Headers = $cabeceras; UseBasicParsing = $true; TimeoutSec = 8 }
    if ($cuerpo) { $p['Body'] = $cuerpo; $p['ContentType'] = 'application/json' }
    try {
        $r = Invoke-WebRequest @p
        return [pscustomobject]@{ Codigo = [int]$r.StatusCode; Texto = [string]$r.Content }
    } catch {
        $c = 0
        if ($_.Exception.Response) { $c = [int]$_.Exception.Response.StatusCode }
        return [pscustomobject]@{ Codigo = $c; Texto = '' }
    }
}

Write-Host "Probando Asterisk en $UrlAri ..."
$r = Pedir-Ari 'GET' '/asterisk/info' ''
switch ($r.Codigo) {
    200 { }
    0 { Fallar "Asterisk no responde en $UrlAri. Revise la IP, el puerto y el firewall del servidor Asterisk. No se cambio nada." }
    401 { Fallar 'Asterisk rechazo el usuario o la contrasena. No se cambio nada.' }
    default { Fallar "La direccion responde, pero no es la interfaz ARI de Asterisk (codigo $($r.Codigo)). No se cambio nada." }
}
Bien "ARI responde (Asterisk $(($r.Texto | ConvertFrom-Json).system.version))"

$prueba = '/asterisk/config/dynamic/res_pjsip/auth/omniguard-prueba'
$cuerpo = '{"fields":[{"attribute":"auth_type","value":"userpass"},{"attribute":"username","value":"prueba"},{"attribute":"password","value":"prueba"}]}'
$r = Pedir-Ari 'PUT' $prueba $cuerpo
if ($r.Codigo -ne 200) { Fallar "Asterisk no deja crear extensiones (codigo $($r.Codigo)). Ejecuta antes preparar-asterisk-existente.sh en el servidor Asterisk. No se cambio nada." }
$null = Pedir-Ari 'DELETE' $prueba ''
Bien 'OmniGuard puede crear extensiones'

# Huella del certificado de WSS: la usan los telefonos de la app para reconocer a este Asterisk.
$huella = ''
$tcp = New-Object Net.Sockets.TcpClient
try {
    if ($tcp.ConnectAsync($Asterisk, $PuertoWss).Wait(5000)) {
        $aceptar = [Net.Security.RemoteCertificateValidationCallback] { param($a, $b, $c, $d) $true }
        $ssl = New-Object Net.Security.SslStream($tcp.GetStream(), $false, $aceptar)
        $ssl.AuthenticateAsClient($Asterisk, $null, [Security.Authentication.SslProtocols]::Tls12, $false)
        $sha = [Security.Cryptography.SHA256]::Create()
        $huella = ([BitConverter]::ToString($sha.ComputeHash($ssl.RemoteCertificate.GetRawCertData()))) -replace '-', ''
        $ssl.Dispose()
    }
} catch { } finally { $tcp.Close() }
if ($huella) { Bien "Puerto $PuertoWss (telefono de la app)" }
else { Fallar "No se pudo conectar con el puerto $PuertoWss (WSS) de Asterisk: el telefono de la app no funcionaria. Revise su firewall. No se cambio nada." }

$cfg = New-ConfigTelefonia -Url $UrlAri -Usuario $Usuario -Clave $clave -HostPublico $Asterisk -Huella $huella
$cfg['sipPort'] = $PuertoSip
$cfg['wssPort'] = $PuertoWss
Escribir-ConfigTelefonia $Datos $cfg
Write-Host 'Configuracion guardada. Reiniciando el servidor OmniGuard...'
if (-not (Reiniciar-ServidorOmniGuard)) {
    Write-Host 'AVISO: el servicio OmniGuard esta detenido; tomara la configuracion al iniciarse.' -ForegroundColor Yellow
    exit 2
}

# La aplicacion "omniguard" aparece en Asterisk cuando el servidor OmniGuard se conecta.
for ($i = 0; $i -lt 30; $i++) {
    if ((Pedir-Ari 'GET' '/applications/omniguard' '').Codigo -eq 200) {
        Bien 'OmniGuard conectado con Asterisk'
        Write-Host ''
        Write-Host 'LISTO. En cada intercomunicador carga:' -ForegroundColor Green
        Write-Host "  Servidor: $Asterisk   Puerto: $PuertoSip UDP   Usuario: su extension   Contrasena: la que escribas en OmniGuard"
        exit 0
    }
    Start-Sleep -Seconds 2
}
Write-Host 'AVISO: se guardo, pero OmniGuard todavia no se conecto. Revise que el modulo Telefonia este activo y mire Telefonia > Estado.' -ForegroundColor Yellow
exit 2
