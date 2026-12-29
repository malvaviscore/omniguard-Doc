"""tamanos.py grande.png: deja la medida de impresión (12 x 12 cm) y saca las versiones chicas (512 px y BMP de 80x84)."""
import struct, sys, zlib, os
D = os.path.dirname(os.path.abspath(__file__))
d = open(sys.argv[1], 'rb').read(); p = 8; z = b''
def ch(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b))
while p < len(d):
    n, t = struct.unpack('>I4s', d[p:p + 8]); b = d[p + 8:p + 8 + n]; p += 12 + n
    if t == b'IHDR': w, h, _, ct = struct.unpack('>IIBB', b[:10]); cab = b
    if t == b'IDAT': z += b
C = {2: 3, 6: 4}[ct]; r = zlib.decompress(z); L = []; pr = bytearray(w * C); q = 0
for y in range(h):
    f = r[q]; s = bytearray(r[q + 1:q + 1 + w * C]); q += 1 + w * C
    if f == 1:
        for i in range(C, w * C): s[i] = (s[i] + s[i - C]) & 255
    elif f == 2: s = bytearray((a + b) & 255 for a, b in zip(s, pr))
    elif f == 3:
        for i in range(w * C): s[i] = (s[i] + ((s[i - C] if i >= C else 0) + pr[i]) // 2) & 255
    elif f == 4:
        for i in range(w * C):
            a = s[i - C] if i >= C else 0; b = pr[i]; e = pr[i - C] if i >= C else 0
            g = a + b - e; A, B, E = abs(g - a), abs(g - b), abs(g - e)
            s[i] = (s[i] + (a if A <= B and A <= E else b if B <= E else e)) & 255
    L.append(s); pr = s
def chica(m):
    o = []
    for y in range(m):
        y0, y1 = y * h // m, max(y * h // m + 1, (y + 1) * h // m); fila = []
        for x in range(m):
            x0, x1 = x * w // m, max(x * w // m + 1, (x + 1) * w // m); n = (y1 - y0) * (x1 - x0)
            fila.append(tuple(sum(sum(L[j][x0 * C + k:x1 * C:C]) for j in range(y0, y1)) // n for k in range(3)))
        o.append(fila)
    return o
def png(f, o): open(f, 'wb').write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', len(o[0]), len(o), 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(b''.join(b'\0' + bytes(v for px in f_ for v in px) for f_ in o), 9)) + ch(b'IEND', b''))
open(D + '/OmniGuard-Operacion-Mapache-portada.png', 'wb').write(d[:8] + ch(b'IHDR', cab) + ch(b'pHYs', struct.pack('>IIB', round(w / .12), round(h / .12), 1)) + ch(b'IDAT', z) + ch(b'IEND', b''))
png(D + '/portada-512.png', chica(512))
m = [[(0, 0, 0)] * 80] * 2 + chica(80) + [[(0, 0, 0)] * 80] * 2
px = b''.join(bytes(v for c in f for v in c[::-1]) for f in m[::-1])
open(D + '/OmniGuard-Operacion-Mapache.bmp', 'wb').write(b'BM' + struct.pack('<IHHI', 54 + len(px), 0, 0, 54) + struct.pack('<IiiHHIIiiII', 40, 80, 84, 1, 24, 0, len(px), 2835, 2835, 0, 0) + px)
png(sys.argv[1] + '.mini.png', [[c for c in f for _ in range(5)] for f in m for _ in range(5)])
print(w, h)
