import sys,os
from fontTools.ttLib import TTFont
src=sys.argv[1]; dst=sys.argv[2]
names={300:'Light',400:'Regular',500:'Medium',600:'SemiBold',700:'Bold'}
for w,n in names.items():
    f=TTFont(os.path.join(src,f"rajdhani-latin-{w}-normal.woff2"))
    f.flavor=None
    f.save(os.path.join(dst,f"Rajdhani-{n}.ttf"))
    nm=f['name']
    print(n, os.path.getsize(os.path.join(dst,f"Rajdhani-{n}.ttf")), nm.getDebugName(1), '|', nm.getDebugName(2), '|', nm.getDebugName(4), '|', f['OS/2'].fsType, '| glyphs', len(f.getGlyphOrder()))
