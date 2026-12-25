import os,sys,glob,numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as nd
S=os.environ['S']; Z='/home/user/Battlegrounds/src/assets/zombies/'; O=S+'/zsheet/'; os.makedirs(O,exist_ok=True)
CW,CH,FOOT,H=248,216,200,176  # 格子、腳底、站立身高
def cut(f):
    a=np.array(Image.open(f).convert('RGB')).astype(int); lum=a.mean(-1); sat=a.max(-1)-a.min(-1)
    ok=(sat<20)&(lum>78); lab,n=nd.label(ok); edge=set(lab[0])|set(lab[-1])|set(lab[:,0])|set(lab[:,-1]); edge.discard(0)
    bg=np.isin(lab,list(edge)); c0=np.median(a[bg&(lum>190)],axis=0); near=(np.abs(a-c0).max(-1)<9)&~bg; l3,n3=nd.label(near)
    if n3 and 'armored' not in f:
        z3=nd.sum(np.ones_like(l3),l3,range(1,n3+1)); bg|=np.isin(l3,[i+1 for i,v in enumerate(z3) if v>90])
    fg=~bg; l2,n2=nd.label(nd.binary_opening(fg,iterations=1)); 
    if n2>1:
        sz=nd.sum(np.ones_like(l2),l2,range(1,n2+1)); keep=[i+1 for i,v in enumerate(sz) if v>max(sz)*.02]; fg&=nd.binary_dilation(np.isin(l2,keep),iterations=2)
    m=Image.fromarray((fg*255).astype('uint8')).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(.7)); im=Image.fromarray(np.dstack([a,np.array(m)]).astype('uint8'),'RGBA'); return im.crop(m.point(lambda v:255 if v>60 else 0).getbbox())
def base(k):
    im=Image.open(Z+k+'.webp').convert('RGBA'); a=np.array(im).astype(int); al=a[...,3].copy()
    # 去掉腳下陰影：半透明的深色像素
    al[al<215]=np.where(al[al<215]>150,al[al<215],0); a[...,3]=al; l,n=nd.label(al>120); sz=nd.sum(np.ones_like(l),l,range(1,n+1)); keep=[i+1 for i,v in enumerate(sz) if v>max(sz)*.03]; a[...,3]=np.where(nd.binary_dilation(np.isin(l,keep)),al,0)
    im=Image.fromarray(a.astype('uint8'),'RGBA'); return im.crop(Image.fromarray(((a[...,3]>120)*255).astype('uint8')).getbbox())
def cx(im):  # 以上半身中心對齊
    a=np.array(im)[...,3]>120; a=a[:int(a.shape[0]*.55)]; return np.nonzero(a)[1].mean()
low={'climber':.72,'night':.82}
def sheet(k):
    P={q:cut(f) for q in ['stepA','stepB','bite','dead','pass'] for f in glob.glob(f'{S}/pose/concept-pose-{k}-{q}.ai.jpg')}
    if not all(q in P for q in ['stepA','stepB','bite','dead']): return print(k,'缺圖')
    if k=='mutant':  # mutant tint：跨步一偏藍，拉回紫色
        a=np.array(P['stepA']).astype(float); m=(a[...,2]>a[...,1]*1.25); a[m,0]*=1.16; a[m,1]*=1.12; a[m,2]*=.86; P['stepA']=Image.fromarray(a.clip(0,255).astype('uint8'),'RGBA')
    h=H*low.get(k,1); st=P['pass'] if 'pass' in P else base(k); fr=[(st,h/st.height)]
    s=h*.96/((P['stepA'].height+P['stepB'].height)/2)
    fr+=[(P['stepA'],s),(P['stepB'],s),(P['bite'],s),(P['dead'],s)]
    o=Image.new('RGBA',(CW*5,CH))
    for i,(im,s2) in enumerate(fr):
        s2=min(s2,(CW-6)/im.width); m=im.resize((round(im.width*s2),round(im.height*s2)),Image.LANCZOS); c=cx(im)*s2 if i<4 else m.width/2
        x=min(max(3,round(CW/2-c)),CW-3-m.width); o.paste(m,(i*CW+x,FOOT-m.height+(8 if i==4 else 0)))
    o.save(O+k+'.webp',quality=84,method=6); print(k,os.path.getsize(O+k+'.webp')//1024,'KB'); return o
if __name__=='__main__':
    ks=['walker','infected','tank','berserker','climber','night','mutant','armored','exploder','screamer','breaker']; R=[(k,sheet(k)) for k in ks]; R=[x for x in R if x[1]]
    t=Image.new('RGB',(CW*5,CH*len(R)),'#4a4038')
    for i,(k,o) in enumerate(R): t.paste(o,(0,i*CH),o)
    t.save(S+'/zsheet.png')
