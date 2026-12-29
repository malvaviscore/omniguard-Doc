# Renderiza todos los fotogramas, reiniciando Edge si se cuelga (máx. 30 intentos).
$dir = $PSScriptRoot
Set-Location $dir
for ($i = 1; $i -le 30; $i++) {
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'video-og\\edge-prof' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  node render.mjs video
  if ($LASTEXITCODE -eq 0) { "listo tras $i intento(s)"; exit 0 }
  "reintento $i (código $LASTEXITCODE)"
}
exit 1
