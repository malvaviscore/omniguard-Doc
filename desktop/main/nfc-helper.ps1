# Ayudante PC/SC de OmniGuard (Windows PowerShell 5.1). Lo lanza main.cjs como proceso hijo.
# Habla JSON por lineas: stdin = comandos, stdout = respuestas. No contiene ni conoce claves:
# solo transmite APDU tal cual entre el servidor (que hace toda la criptografia) y la tarjeta.
#   {"id":1,"cmd":"list"}
#   {"id":2,"cmd":"wait","reader":"...","timeoutMs":30000}   -> {uid, atr}
#   {"id":3,"cmd":"transmit","apdu":"90600000..."}            -> {resp}
#   {"id":4,"cmd":"release"}
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Pcsc
{
    [DllImport("winscard.dll")] static extern int SCardEstablishContext(uint scope, IntPtr r1, IntPtr r2, out IntPtr ctx);
    [DllImport("winscard.dll")] static extern int SCardReleaseContext(IntPtr ctx);
    [DllImport("winscard.dll", CharSet = CharSet.Unicode)] static extern int SCardListReadersW(IntPtr ctx, string groups, char[] readers, ref uint len);
    [DllImport("winscard.dll", CharSet = CharSet.Unicode)] static extern int SCardConnectW(IntPtr ctx, string reader, uint share, uint protocols, out IntPtr card, out uint active);
    [DllImport("winscard.dll")] static extern int SCardDisconnect(IntPtr card, uint disposition);
    [DllImport("winscard.dll")] static extern int SCardTransmit(IntPtr card, byte[] sendPci, byte[] send, uint sendLen, IntPtr recvPci, byte[] recv, ref uint recvLen);
    [DllImport("winscard.dll", CharSet = CharSet.Unicode)] static extern int SCardStatusW(IntPtr card, char[] reader, ref uint readerLen, out uint state, out uint protocol, byte[] atr, ref uint atrLen);

    static IntPtr ctx = IntPtr.Zero;
    static IntPtr card = IntPtr.Zero;
    static uint proto = 0;
    public static byte[] Atr = new byte[0];

    public static string Err(int rc) { return "PC/SC 0x" + ((uint)rc).ToString("X8"); }

    static void Ctx()
    {
        if (ctx != IntPtr.Zero) return;
        int rc = SCardEstablishContext(2, IntPtr.Zero, IntPtr.Zero, out ctx); // SCARD_SCOPE_SYSTEM
        if (rc != 0) { ctx = IntPtr.Zero; throw new Exception(rc == unchecked((int)0x8010001D) ? "El servicio de tarjetas inteligentes (SCardSvr) no esta disponible." : Err(rc)); }
    }

    public static string[] List()
    {
        Ctx();
        uint len = 0;
        int rc = SCardListReadersW(ctx, null, null, ref len);
        if (rc == unchecked((int)0x8010002E) || rc == unchecked((int)0x80100002)) return new string[0]; // NO_READERS_AVAILABLE
        if (rc != 0) throw new Exception(Err(rc));
        char[] buf = new char[len];
        rc = SCardListReadersW(ctx, null, buf, ref len);
        if (rc != 0) throw new Exception(Err(rc));
        var res = new List<string>();
        foreach (var s in new string(buf).Split('\0')) if (s.Length > 0) res.Add(s);
        return res.ToArray();
    }

    public static void Release()
    {
        if (card != IntPtr.Zero) { SCardDisconnect(card, 1); card = IntPtr.Zero; } // RESET_CARD: limpia la autenticacion
    }

    // Intenta conectar; devuelve null si no hay tarjeta todavia.
    public static string TryConnect(string reader)
    {
        Ctx();
        Release();
        IntPtr c; uint act;
        int rc = SCardConnectW(ctx, reader, 2, 3, out c, out act); // SHARED, T0|T1
        if (rc != 0)
        {
            uint u = (uint)rc;
            if (u == 0x8010000C || u == 0x80100069 || u == 0x80100066 || u == 0x8010000B || u == 0x80100016) return null; // sin tarjeta / retirada / no responde / compartida
            throw new Exception(Err(rc));
        }
        card = c; proto = act;
        // ATR
        uint rl = 256, al = 64, st, pr; char[] rn = new char[256]; byte[] atr = new byte[64];
        if (SCardStatusW(card, rn, ref rl, out st, out pr, atr, ref al) == 0) { Atr = new byte[al]; Array.Copy(atr, Atr, al); }
        return "ok";
    }

    public static byte[] Transmit(byte[] apdu)
    {
        if (card == IntPtr.Zero) throw new Exception("No hay tarjeta conectada.");
        byte[] pci = new byte[8];
        BitConverter.GetBytes(proto).CopyTo(pci, 0);
        BitConverter.GetBytes((uint)8).CopyTo(pci, 4);
        byte[] recv = new byte[600];
        uint rlen = (uint)recv.Length;
        int rc = SCardTransmit(card, pci, apdu, (uint)apdu.Length, IntPtr.Zero, recv, ref rlen);
        if (rc != 0) throw new Exception(Err(rc));
        byte[] r = new byte[rlen];
        Array.Copy(recv, r, rlen);
        return r;
    }
}
'@

function ToHex([byte[]]$b) { if ($null -eq $b -or $b.Length -eq 0) { return '' }; ($b | ForEach-Object { $_.ToString('X2') }) -join '' }
function FromHex([string]$s) {
  if ($s.Length % 2 -ne 0 -or $s -notmatch '^[0-9A-Fa-f]*$') { throw 'APDU invalido.' }
  $o = New-Object byte[] ($s.Length / 2)
  for ($i = 0; $i -lt $o.Length; $i++) { $o[$i] = [Convert]::ToByte($s.Substring(2 * $i, 2), 16) }
  , $o
}
function Reply($id, $obj) {
  $obj['id'] = $id
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
while (($line = [Console]::In.ReadLine()) -ne $null) {
  if (-not $line.Trim()) { continue }
  $id = 0
  try {
    $m = $line | ConvertFrom-Json
    $id = $m.id
    switch ($m.cmd) {
      'list' {
        # Sin ningun lector instalado Windows no arranca SCardSvr: se informa lista vacia, no error.
        $names = @()
        try { $names = @([Pcsc]::List()) } catch { if ($_.Exception.Message -notmatch 'SCardSvr') { throw } }
        Reply $id @{ ok = $true; readers = $names }
      }
      'wait' {
        $deadline = [DateTime]::UtcNow.AddMilliseconds([Math]::Min([Math]::Max([int]$m.timeoutMs, 1000), 120000))
        $found = $false
        while ([DateTime]::UtcNow -lt $deadline) {
          if ([Pcsc]::TryConnect([string]$m.reader)) { $found = $true; break }
          Start-Sleep -Milliseconds 250
        }
        if (-not $found) { Reply $id @{ ok = $false; error = 'No se detecto ninguna tarjeta en el lector.' }; break }
        # UID por la orden estandar de PC/SC (FF CA 00 00 00); si el lector no la soporta se informa sin UID.
        $uid = ''
        try {
          $r = [Pcsc]::Transmit([byte[]](0xFF, 0xCA, 0x00, 0x00, 0x00))
          if ($r.Length -gt 2 -and $r[$r.Length - 2] -eq 0x90 -and $r[$r.Length - 1] -eq 0x00) { $uid = ToHex ([byte[]]$r[0..($r.Length - 3)]) }
        } catch { }
        Reply $id @{ ok = $true; uid = $uid; atr = (ToHex ([Pcsc]::Atr)) }
      }
      'transmit' {
        $resp = [Pcsc]::Transmit((FromHex ([string]$m.apdu)))
        Reply $id @{ ok = $true; resp = (ToHex $resp) }
      }
      'release' { [Pcsc]::Release(); Reply $id @{ ok = $true } }
      default { Reply $id @{ ok = $false; error = 'Comando desconocido.' } }
    }
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $_.Exception.InnerException.Message }
    Reply $id @{ ok = $false; error = $msg }
  }
}
[Pcsc]::Release()
