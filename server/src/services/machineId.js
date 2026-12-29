// Huella física del equipo (docs/formato-licencias.md). Cada dato se lee aislado: si uno falla queda en null.
// En producción corre como LocalService: al log van solo los NOMBRES de los datos obtenidos, nunca sus valores.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const TIMEOUT_MS = 20_000;

// ---------- Normalización ----------
const FILLER = new Set([
  'NONE', 'N/A', 'NA', 'DEFAULT STRING', 'NOT SPECIFIED', 'NOT APPLICABLE', 'NOT AVAILABLE', 'SYSTEM SERIAL NUMBER',
  'SYSTEM PRODUCT NAME', 'BASE BOARD SERIAL NUMBER', 'CHASSIS SERIAL NUMBER', 'SERIAL NUMBER', 'OEM', 'UNKNOWN', 'INVALID',
  'EMPTY', '0123456789', '123456789', '1234567890', '03000200-0400-0500-0006-000700080009',
]);

/** Texto en mayúsculas sin espacios a los lados, o null si falta o es de relleno. */
export function normalizeValue(v) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f]/g, '').trim().toUpperCase();
  if (!s || s.length > 200) return null;
  if (FILLER.has(s) || s.startsWith('TO BE FILLED')) return null;
  if (/^[0\s\-.:_]+$/.test(s) || /^[F\s\-.:_]+$/.test(s) || /^[X.\-]+$/.test(s)) return null;
  return s;
}

/** 12 hex en mayúsculas sin separadores, ordenadas y sin repetidas. */
export function normalizeMacs(list) {
  const out = new Set();
  for (const m of Array.isArray(list) ? list : []) {
    const s = typeof m === 'string' ? m.replace(/[\s:.\-]/g, '').toUpperCase() : '';
    if (/^[0-9A-F]{12}$/.test(s) && !/^(0{12}|F{12})$/.test(s)) out.add(s);
  }
  return [...out].sort().slice(0, 32);
}

const label = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) : '');

// ---------- Windows: un solo PowerShell (CIM) ----------
// Sin comillas dobles: el texto viaja como un único argumento de -Command.
export const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$r = @{ errors = @(); macs = @() }
function Leer([string]$n, [scriptblock]$b) { try { & $b } catch { $r.errors += $n } }
Leer 'boardUuid' { $r.boardUuid = [string](Get-CimInstance Win32_ComputerSystemProduct | Select-Object -First 1).UUID }
Leer 'boardSerial' { $r.boardSerial = [string](Get-CimInstance Win32_BaseBoard | Select-Object -First 1).SerialNumber }
Leer 'biosSerial' { $r.biosSerial = [string](Get-CimInstance Win32_BIOS | Select-Object -First 1).SerialNumber }
Leer 'cpuId' { $c = Get-CimInstance Win32_Processor | Select-Object -First 1; $r.cpuId = [string]$c.ProcessorId; $r.cpu = [string]$c.Name }
Leer 'diskSerial' {
  $ld = Get-CimInstance Win32_LogicalDisk -Filter ('DeviceID=''' + $env:SystemDrive + '''')
  $part = Get-CimAssociatedInstance -InputObject $ld -ResultClassName Win32_DiskPartition | Select-Object -First 1
  $disk = Get-CimAssociatedInstance -InputObject $part -ResultClassName Win32_DiskDrive | Select-Object -First 1
  $r.diskSerial = [string]$disk.SerialNumber
}
Leer 'osId' { $r.osId = [string][Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine', 'Registry64').OpenSubKey('SOFTWARE\\Microsoft\\Cryptography').GetValue('MachineGuid') }
Leer 'macs' { $r.macs = @(Get-CimInstance Win32_NetworkAdapter | Where-Object { $_.PhysicalAdapter -and $_.MACAddress -and ($_.PNPDeviceID -match '^(PCI|USB|VMBUS)\\\\') } | ForEach-Object { [string]$_.MACAddress }) }
Leer 'system' { $s = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1; $r.name = [string]$s.Name; $r.manufacturer = [string]$s.Manufacturer; $r.model = [string]$s.Model; $r.memory = [double]$s.TotalPhysicalMemory }
Leer 'os' { $r.os = [string](Get-CimInstance Win32_OperatingSystem | Select-Object -First 1).Caption }
ConvertTo-Json -InputObject $r -Compress
`;

function runPowerShell(script) {
  const exe = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (err, stdout) =>
      err ? reject(new Error(err.killed ? 'se agotó el tiempo' : `PowerShell terminó con error ${err.code ?? ''}`.trim())) : resolve(stdout)
    );
  });
}

async function readWindows(run) {
  const out = await run(WINDOWS_SCRIPT);
  const raw = JSON.parse(String(out).replace(/^\uFEFF/, '').trim());
  return { raw, errors: [raw.errors].flat().filter(Boolean) };
}

// ---------- Linux ----------
function readLinux(files) {
  const errors = [];
  const text = (p, field) => {
    try {
      return String(files.readFileSync(p, 'utf8')).replace(/\0/g, '').trim();
    } catch (e) {
      if (field && e.code !== 'ENOENT') errors.push(field);
      return null;
    }
  };
  const raw = {
    osId: text('/etc/machine-id') || text('/var/lib/dbus/machine-id'),
    boardUuid: text('/sys/class/dmi/id/product_uuid'),
    boardSerial: text('/sys/class/dmi/id/board_serial') || text('/proc/device-tree/serial-number'),
    manufacturer: text('/sys/class/dmi/id/sys_vendor'),
    model: text('/sys/class/dmi/id/product_name') || text('/proc/device-tree/model'),
    os: /^PRETTY_NAME="?([^"\n]*)"?$/m.exec(text('/etc/os-release') ?? '')?.[1] ?? 'Linux',
    macs: [],
  };
  try {
    for (const n of files.readdirSync('/sys/class/net'))
      if (files.existsSync(`/sys/class/net/${n}/device`)) raw.macs.push(text(`/sys/class/net/${n}/address`, 'macs'));
  } catch {
    errors.push('macs');
  }
  try {
    // Disco que contiene la raíz (si no es un dispositivo de bloques directo, queda sin dato).
    const dev = /^\d+ \d+ (\d+:\d+) \S+ \/ /m.exec(text('/proc/self/mountinfo') ?? '')?.[1];
    if (dev) {
      let dir = files.realpathSync(`/sys/dev/block/${dev}`);
      if (files.existsSync(`${dir}/partition`)) dir = path.posix.dirname(dir);
      raw.diskSerial = text(`${dir}/device/serial`) || text(`${dir}/serial`) || text(`${dir}/device/wwid`) || text(`${dir}/wwid`);
    }
  } catch {
    /* sin serie de disco */
  }
  return { raw, errors };
}

/**
 * Lee la huella. Devuelve { machine, fingerprint, errors }. Lanza solo si no se pudo leer nada (p. ej. PowerShell no
 * responde). `platform`, `run` (PowerShell) y `files` (fs) son inyectables para pruebas.
 */
export async function readMachine({ platform = process.platform, run = runPowerShell, files = fs } = {}) {
  const { raw, errors } = platform === 'win32' ? await readWindows(run) : readLinux(files);
  const fingerprint = {
    boardUuid: normalizeValue(raw.boardUuid),
    boardSerial: normalizeValue(raw.boardSerial),
    biosSerial: normalizeValue(raw.biosSerial),
    diskSerial: normalizeValue(raw.diskSerial),
    cpuId: normalizeValue(raw.cpuId),
    osId: normalizeValue(raw.osId),
    macs: normalizeMacs([raw.macs].flat()),
  };
  const bytes = Number(raw.memory) || os.totalmem();
  const machine = {
    name: label(raw.name) || label(os.hostname()),
    manufacturer: label(raw.manufacturer),
    model: label(raw.model),
    os: label(raw.os),
    platform,
    cpu: label(raw.cpu) || label(os.cpus()[0]?.model),
    memoryGb: Math.round(bytes / 1024 ** 3),
  };
  return { machine, fingerprint, errors };
}

/** Nombres de los datos obtenidos (para el log). */
export const obtainedFields = (f) => Object.entries(f).filter(([, v]) => (Array.isArray(v) ? v.length : v)).map(([k]) => k);
