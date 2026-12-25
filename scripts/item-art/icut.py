import cv2,glob,os,json,sys,numpy as np
from scipy import ndimage as nd
from PIL import Image,ImageDraw
from multiprocessing import Pool
S=os.environ['S']  # 原始產圖所在資料夾; R='/home/user/Battlegrounds/src/assets/'
g=lambda f:os.path.basename(f)[13:-7]; D={}
for f in glob.glob(S+'/it/*'): D[g(f)]=f
for f in glob.glob(S+'/t4/*item-lmg*')+glob.glob(S+'/t4/*item-crossbow*')+glob.glob(S+'/t7/*'): D[g(f)]=f
for k in('heavyXbow','repeater'): D['crossbow-'+k]=f'{S}/t8/concept-item-redo-{k}.ai.jpg'
D['lmg-m249']=S+'/t8/concept-item-redo-m249.ai.jpg'
for k in('huntXbow','tacXbow'): D['crossbow-'+k]=f'{S}/t10/concept-item-crossbow-{k}.ai.jpg'
D['crossbow-carbonXbow']=S+'/t8/concept-item-redo-tacXbow.ai.jpg'
for f in glob.glob(S+'/t9/*'): D[g(f)]=f
NOHOLE=set(json.load(open(S+'/nohole.json'))) if os.path.exists(S+'/nohole.json') else set()
STR=set(json.load(open(S+'/strict.json'))) if os.path.exists(S+'/strict.json') else set()
def cut(key):
    a=cv2.imread(D[key]); a=cv2.resize(a,(512,512)) if a.shape[0]!=512 else a; f=a.astype(int); k=key.split('-')[1]
    bgc=np.median(np.concatenate([f[2],f[:,2],f[:,-3]]),0); mx,mn=f.max(2),f.min(2); lum=f.mean(2)
    neu=((mx-mn)<26)&(lum>90)&(lum<bgc.mean()+(14 if k in STR else 24))
    lab,n=nd.label(neu); edge=set(np.unique(np.concatenate([lab[0],lab[-1],lab[:,0],lab[:,-1]])))-{0}
    bg=np.isin(lab,list(edge)); solid=nd.binary_fill_holes(~bg)
    if k not in NOHOLE:
        near=(np.abs(f-bgc).max(2)<16)&~bg; l2,n2=nd.label(near)
        for i,s in enumerate(nd.sum(near,l2,range(1,n2+1)),1):
            if s>120 and f[l2==i].std(0).max()<4.5: solid&=~nd.binary_dilation(l2==i)
        solid&=~bg|nd.binary_fill_holes(~bg)
    fg=solid; l3,n3=nd.label(fg); sz=nd.sum(fg,l3,range(1,n3+1)); fg=np.isin(l3,[i+1 for i,s in enumerate(sz) if s>0.02*max(sz)])
    fg=nd.binary_erosion(fg); return a,fg
def pack(a,fg):
    al=cv2.GaussianBlur(fg.astype(np.float32)*255,(0,0),0.8)
    ys,xs=np.where(fg); y0,y1,x0,x1=ys.min(),ys.max()+1,xs.min(),xs.max()+1; m=int(max(y1-y0,x1-x0)*1.09)+4
    o=np.zeros((m,m,4),np.float32); oy,ox=(m-(y1-y0))//2,(m-(x1-x0))//2
    o[oy:oy+y1-y0,ox:ox+x1-x0]=np.dstack([a.astype(np.float32)*(al/255)[...,None],al])[y0:y1,x0:x1]
    o=cv2.resize(o,(128,128),interpolation=cv2.INTER_AREA); al=o[...,3]/255
    e=cv2.GaussianBlur(cv2.dilate(al,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(7,7))),(0,0),0.7)*0.9
    A=al+e*(1-al); c=(o[...,:3]+np.array([206,220,226])*(e*(1-al))[...,None])/np.maximum(A,1e-3)[...,None]
    return Image.fromarray(np.clip(np.dstack([c[...,::-1],A*255]),0,255).astype(np.uint8))
PAL=json.load(open(S+'/pal.json'))
PAL['van'][1]=['#1e88e5']; PAL['heavyBike'][3]=['#fbc02d']
GREY={'scooter100':150,'van':165,'truck':75}
HUE={'kickScooter':2,'bicycle':None,'moped50':None,'motorcycle150':2,'heavyBike':None,'car':None}
def hexrgb(h): return np.array([int(h[i:i+2],16) for i in(1,3,5)],float)
def paint(a,fg,k,to):
    rgb=a[...,::-1].astype(np.float32); hsv=cv2.cvtColor(a,cv2.COLOR_BGR2HSV_FULL).astype(float); H,Sx,V=hsv[...,0],hsv[...,1],hsv[...,2]; mx,mn=rgb.max(2),rgb.min(2)
    if k in GREY: m=fg&((mx-mn)<30)&(V>GREY[k]); t=hexrgb(to[0]); ref=np.percentile(V[m],75)
    else:
        s=fg&(Sx>90)&(V>50); hist=np.bincount(H[s].astype(int),minlength=256); hh=nd.uniform_filter1d(hist.astype(float),9,mode='wrap').argmax()
        d=np.abs((H-hh+128)%256-128); m=fg&(d<(20 if k!='bus' else 14))&(Sx>70)&(V>38); t=hexrgb(to[-1] if k=='heavyBike' else to[0]); ref=np.percentile(V[m],70)
    w=cv2.GaussianBlur(m.astype(np.float32),(0,0),0.9)[...,None]; n=np.clip((V/ref)[...,None],0,1.35); lo=t.mean()
    t=np.maximum(t,62) if lo<62 else t
    return np.clip(rgb*(1-w)+np.clip(t*n,0,255)*w,0,255)[...,::-1].astype(np.uint8)
def one(key):
    t,k=key.split('-'); a,fg=cut(key); out=[]
    if t=='vehicle':
        for i,to in enumerate(PAL[k]): out.append((f'items/{k}__c{i}',pack(a if (k,i)==('van',0) else paint(a,fg,k,to),fg)))
        out.append((f'items/{k}',out[0][1])) if 0 else None
    else: out.append((('gear/' if t not in('fabric','part','med','ammo') else 'items/')+k,pack(a,fg)))
    for n,im in out: im.save(R+n+'.webp',quality=84,method=6)
    return key,out
if __name__=='__main__':
    os.makedirs(R+'items',exist_ok=True); old={'helmet','armor','legs','gloves','boots'}
    K=[k for k in D if k.split('-')[0] not in old]+['armor-coverall','gloves-wraps']
    K=sys.argv[1].split(',') if len(sys.argv)>1 else sorted(K)
    with Pool() as p: Rr=p.map(one,K)
    G={'w':[],'v':[],'s':[]}
    for k,o in Rr: G['v' if k.startswith('vehicle') else 's' if o[0][0].startswith('items') else 'w']+=o
    for n,L in G.items():
        if not L: continue
        c=16 if n=='v' else 14; sh=Image.new('RGB',(c*132,-(-len(L)//c)*146),'#5a3b6a'); d=ImageDraw.Draw(sh)
        for i,(t,im) in enumerate(L): sh.paste(im,(i%c*132,i//c*146),im); d.text((i%c*132+2,i//c*146+130),t.split('/')[1],fill='#fff',font_size=12)
        sh.save(f'{S}/ic-{n}.png')
