import pymupdf,sys
import os
b = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
d=pymupdf.open(b+r"\manual\OmniGuard-Manual-de-Marca.pdf")
print(len(d), d[0].rect)
for i,p in enumerate(d):
    p.get_pixmap(dpi=170).save(sys.argv[1]+"/p%02d.png"%(i+1))
