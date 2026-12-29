param([string]$Docx, [string]$Pdf, [string]$PngDir, [string]$Pages = "")
# Word: actualiza índice y campos, guarda el .docx y exporta PDF. Luego Windows.Data.Pdf → PNG.
$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $d = $word.Documents.Open($Docx, $false, $false)
  foreach ($t in $d.TablesOfContents) { $t.Update() }
  $d.Fields.Update() | Out-Null
  foreach ($t in $d.TablesOfContents) { $t.Update() }
  $d.Save()
  $d.ExportAsFixedFormat($Pdf, 17)
  "Paginas: " + $d.ComputeStatistics(2)
  $d.Close($false)
} finally { $word.Quit() }

if (-not $PngDir) { return }
New-Item -ItemType Directory -Force $PngDir | Out-Null
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Wait-Op($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(); $task.Result }
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Pdf)) ([Windows.Storage.StorageFile])
$pdfDoc = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$list = if ($Pages) { $Pages -split ',' | ForEach-Object { [int]$_ } } else { 1..$pdfDoc.PageCount }
foreach ($i in $list) {
  if ($i -gt $pdfDoc.PageCount) { continue }
  $page = $pdfDoc.GetPage($i - 1)
  $folder = Wait-Op ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($PngDir)) ([Windows.Storage.StorageFolder])
  $out = Wait-Op ($folder.CreateFileAsync(("p{0:D3}.png" -f $i), 1)) ([Windows.Storage.StorageFile])
  $stream = Wait-Op ($out.OpenAsync(1)) ([Windows.Storage.Streams.IRandomAccessStream])
  $opt = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $opt.DestinationWidth = 900
  $asAction.Invoke($null, @($page.RenderToStreamAsync($stream, $opt))).Wait()
  $stream.Dispose()
}
"PNG en $PngDir"
