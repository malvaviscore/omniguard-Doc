import pymupdf, os
from common import OUTROOT, ASSETS
HERE = os.path.dirname(os.path.abspath(__file__))
b = os.path.dirname(os.path.dirname(HERE))
out = os.path.join(ASSETS, "crops")
os.makedirs(out,exist_ok=True)
d=pymupdf.open(os.path.join(OUTROOT, "manual", "OmniGuard-Manual-de-Marca.pdf"))
k=72/170
crops={
 'logo-versiones':(3,(108,368,1881,1140)),
 'construccion':(4,(108,280,962,1168)),
 'construccion-horizontal':(4,(1031,280,1881,615)),
 'proteccion':(5,(108,280,980,590)),
 'usos-correctos':(6,(108,365,1881,1128)),
 'usos-incorrectos':(7,(108,280,1881,1084)),
 'tipografia':(10,(108,265,1881,800)),
 'iconos':(11,(108,273,1372,992)),
 'camara-bullet':(11,(1440,273,1881,727)),
 'elementos-graficos':(12,(108,280,1881,694)),
 'tarjeta-frente':(13,(108,272,962,748)),
 'tarjeta-dorso':(13,(1027,272,1881,748)),
 'firma-correo':(13,(108,905,962,1202)),
 'hoja-membretada':(14,(108,273,811,1268)),
 'credencial':(15,(1112,273,1473,848)),
 'ploteo':(16,(108,273,1380,798)),
 'rollup':(16,(1459,273,1881,1276)),
}
for n,(p,r) in crops.items():
    clip=pymupdf.Rect(*[v*k for v in r])
    d[p-1].get_pixmap(dpi=250,clip=clip).save(f"{out}\\{n}.png")
print(len(crops))
