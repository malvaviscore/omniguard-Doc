# Mezcla: narración de cada escena en su instante + fondo musical suave sintetizado (sin archivos externos).
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
$tl = Get-Content "$dir\timeline.json" -Raw | ConvertFrom-Json
$total = ($tl[-1].start + $tl[-1].dur)
$inputs = @(); $filters = @(); $labels = @()
for ($i = 0; $i -lt $tl.Count; $i++) {
  $s = $tl[$i]
  $inputs += '-i'; $inputs += "$dir\audio\$($s.id).wav"
  $ms = [int][math]::Round(($s.start + $s.lead) * 1000)
  $filters += "[$i`:a]aresample=48000,adelay=$ms|$ms,apad[n$i]"
  $labels += "[n$i]"
}
# Pad: acorde suave (La menor add9) con trémolo lento; volumen bajo bajo la voz.
$pad = "aevalsrc='0.05*sin(2*PI*110*t)*(0.6+0.4*sin(2*PI*0.07*t))+0.04*sin(2*PI*164.81*t)*(0.6+0.4*sin(2*PI*0.05*t+1))+0.035*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*0.09*t+2))+0.03*sin(2*PI*246.94*t)*(0.5+0.5*sin(2*PI*0.06*t+3))+0.02*sin(2*PI*329.63*t)*(0.5+0.5*sin(2*PI*0.04*t))':s=48000:d=$total,lowpass=f=900,afade=t=in:d=2,afade=t=out:st=$($total-3):d=3,volume=0.55[pad]"
$filters += $pad
$fc = ($filters -join ';') + ';' + ($labels -join '') + "amix=inputs=$($tl.Count):normalize=0:duration=longest,volume=1.6,highpass=f=70[voz];[voz][pad]amix=inputs=2:normalize=0:duration=first,atrim=0:$total,alimiter=limit=0.95[out]"
& ffmpeg -y -v error @inputs -filter_complex $fc -map '[out]' -ac 2 -c:a pcm_s16le "$dir\mezcla.wav"
& ffprobe -v error -show_entries format=duration -of csv=p=0 "$dir\mezcla.wav"
