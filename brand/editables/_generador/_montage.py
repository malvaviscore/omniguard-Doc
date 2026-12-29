import pymupdf,sys
from PIL import Image
pdf,out,start,n,cols,w=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4]),int(sys.argv[5]),int(sys.argv[6])
d=pymupdf.open(pdf); ims=[]
for i in range(start,min(start+n,len(d))):
    pm=d[i].get_pixmap(dpi=100); im=Image.frombytes('RGB',(pm.width,pm.height),pm.samples); r=w/im.width; ims.append(im.resize((w,int(im.height*r))))
h=max(i.height for i in ims); rows=(len(ims)+cols-1)//cols
sh=Image.new('RGB',(cols*w,rows*h),'#777')
for k,im in enumerate(ims): sh.paste(im,((k%cols)*w,(k//cols)*h))
sh.save(out)
