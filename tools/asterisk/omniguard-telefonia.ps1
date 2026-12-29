# OmniGuard - funciones de telefonia compartidas (se cargan con punto: . .\omniguard-telefonia.ps1).
# Las usan install-asterisk-wsl.ps1 y omnicontrol-servidor.ps1. No hacen nada al cargarse.
# Solo ASCII (Windows PowerShell 5.1). Nunca escriben la clave ARI en pantalla ni en registros.

function ConvertTo-RutaWsl([string]$ruta) {
    $d = $ruta -replace '\\', '/'
    return '/mnt/' + $d.Substring(0, 1).ToLower() + $d.Substring(2)
}

# Interpreta ari.conf. Devuelve Ok, Usuario, Clave y Motivo (por que no se pudo).
function Leer-AriConf([string]$texto) {
    $secciones = [ordered]@{}
    $actual = $null
    $enBloque = $false
    foreach ($linea in ($texto -split "`r?`n")) {
        $l = $linea.TrimStart([char]0xFEFF)
        if ($enBloque) {
            $fin = $l.IndexOf('--;')
            if ($fin -lt 0) { continue }
            $l = $l.Substring($fin + 3)
            $enBloque = $false
        }
        while ($true) {
            $ini = [regex]::Match($l, '(?<!\\);--(?!-)')
            if (-not $ini.Success) { break }
            $fin = $l.IndexOf('--;', $ini.Index + 3)
            if ($fin -lt 0) { $l = $l.Substring(0, $ini.Index); $enBloque = $true; break }
            $l = $l.Remove($ini.Index, $fin + 3 - $ini.Index)
        }
        $c = [regex]::Match($l, '(?<!\\);')
        if ($c.Success) { $l = $l.Substring(0, $c.Index) }
        $l = $l.Replace('\;', ';').Trim()
        if (-not $l) { continue }
        $m = [regex]::Match($l, '^\[([^\]]+)\]\s*(\(.*\))?$')
        if ($m.Success) {
            $actual = $m.Groups[1].Value.Trim()
            if (-not $secciones.Contains($actual)) { $secciones[$actual] = @{} }
            continue
        }
        $m = [regex]::Match($l, '^([^=]+?)\s*=>?\s*(.*)$')
        if ($m.Success -and $null -ne $actual) { $secciones[$actual][$m.Groups[1].Value.Trim().ToLower()] = $m.Groups[2].Value.Trim() }
    }

    $mal = { param($motivo) return [pscustomobject]@{ Ok = $false; Usuario = ''; Clave = ''; Motivo = $motivo } }
    $usuarios = @($secciones.Keys | Where-Object { $_ -ne 'general' -and $secciones[$_]['type'] -eq 'user' })
    if ($usuarios.Count -eq 0) { return (& $mal 'ari.conf no define ningun usuario.') }
    $nombre = $usuarios | Where-Object { $_ -eq 'omniguard' } | Select-Object -First 1
    if (-not $nombre) { $nombre = $usuarios | Where-Object { $secciones[$_]['read_only'] -notmatch '^(yes|true|1|on)$' } | Select-Object -First 1 }
    if (-not $nombre) { return (& $mal 'ari.conf solo tiene usuarios de solo lectura.') }
    $s = $secciones[$nombre]
    $formato = [string]$s['password_format']
    if ($formato -and $formato -ne 'plain') { return (& $mal "La clave del usuario '$nombre' esta cifrada en ari.conf (password_format = $formato): no se puede recuperar.") }
    $clave = [string]$s['password']
    if (-not $clave -or $clave -eq '@@ARI_PASS@@') { return (& $mal "El usuario '$nombre' no tiene clave en ari.conf.") }
    return [pscustomobject]@{ Ok = $true; Usuario = [string]$nombre; Clave = $clave; Motivo = '' }
}

# Mismos campos que telephony.json. Los valores vacios se omiten (el servidor usa los de fabrica).
function New-ConfigTelefonia {
    param([string]$Url, [string]$Usuario, [string]$Clave, [string]$HostPublico, [string]$Huella, [string]$DirLocal, [string]$DirAsterisk)
    $cfg = [ordered]@{ enabled = $true; ariUrl = $Url; ariUser = $Usuario; ariPassword = $Clave }
    if ($HostPublico) { $cfg['publicHost'] = $HostPublico }
    if ($Huella) { $cfg['certFingerprint'] = $Huella }
    if ($DirLocal) { $cfg['soundsDirLocal'] = $DirLocal }
    if ($DirAsterisk) { $cfg['soundsDirAsterisk'] = $DirAsterisk }
    return $cfg
}

# Escribe <DataDir>\data\telefonia-instalador.json (UTF-8 sin BOM); el servidor lo importa al arrancar y lo borra.
function Escribir-ConfigTelefonia([string]$DataDir, $Config) {
    $carpeta = Join-Path $DataDir 'data'
    New-Item -ItemType Directory -Force $carpeta | Out-Null
    $archivo = Join-Path $carpeta 'telefonia-instalador.json'
    [IO.File]::WriteAllText($archivo, '', (New-Object Text.UTF8Encoding($false)))
    # En la instalacion estandar, el archivo (con la clave) queda solo para SYSTEM, Administradores y los servicios.
    if ($env:ProgramData -and $archivo.StartsWith($env:ProgramData, [StringComparison]::OrdinalIgnoreCase)) {
        & icacls.exe $archivo /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' '*S-1-5-19:M' | Out-Null
        if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $archivo -Force; throw 'icacls fallo al proteger telefonia-instalador.json.' }
    }
    [IO.File]::WriteAllText($archivo, ($Config | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
}

# Reinicia SOLO OmniControlServer y solo si estaba en marcha, para que importe la configuracion.
function Reiniciar-ServidorOmniGuard {
    $s = Get-Service -Name 'OmniControlServer' -ErrorAction SilentlyContinue
    if (-not $s -or $s.Status -eq 'Stopped') { return $false }
    & sc.exe stop OmniControlServer | Out-Null
    $s.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    & sc.exe start OmniControlServer | Out-Null
    return $true
}
