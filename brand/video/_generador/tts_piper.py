# Narración con Piper (local). Uso: python tts_piper.py <modelo.onnx>
import json, sys, wave
from pathlib import Path
from piper import PiperVoice, SynthesisConfig

DIR = Path(__file__).parent
voice = PiperVoice.load(sys.argv[1])
cfg = SynthesisConfig(length_scale=1.04, noise_scale=0.6, noise_w_scale=0.8)
# Solo afecta al audio: siglas que la voz lee mejor deletreadas así.
SUBS = {"DESFire": "Des Fáier"}
(DIR / "audio").mkdir(exist_ok=True)
for esc in json.loads((DIR / "guion.json").read_text(encoding="utf-8")):
    texto = esc["texto"]
    for k, v in SUBS.items():
        texto = texto.replace(k, v)
    with wave.open(str(DIR / "audio" / f"{esc['id']}.wav"), "wb") as w:
        first = True
        for chunk in voice.synthesize(texto, syn_config=cfg):
            if first:
                w.setnchannels(chunk.sample_channels); w.setsampwidth(chunk.sample_width); w.setframerate(chunk.sample_rate); first = False
            w.writeframes(chunk.audio_int16_bytes)
            w.writeframes(b"\x00\x00" * int(chunk.sample_rate * 0.22))  # pausa entre oraciones
    print(esc["id"], "ok")
