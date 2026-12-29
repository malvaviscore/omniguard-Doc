"""Word deja el nombre de la cuenta de Office en «última modificación por»: se reemplaza por el autor del documento."""
import os, re, shutil, sys, zipfile

for ruta in sys.argv[1:]:
    tmp = ruta + '.tmp'
    with zipfile.ZipFile(ruta) as src, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as dst:
        for info in src.infolist():
            data = src.read(info)
            if info.filename == 'docProps/core.xml':
                s = data.decode('utf8')
                autor = re.search(r'<dc:creator>([^<]*)<', s).group(1)
                data = re.sub(r'(<cp:lastModifiedBy>)[^<]*', lambda m: m.group(1) + autor, s).encode('utf8')
            dst.writestr(info, data, info.compress_type)
    shutil.copyfile(tmp, ruta)
    os.remove(tmp)
