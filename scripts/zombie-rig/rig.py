import os,sys,math,numpy as np,cv2
from PIL import Image
from scipy.interpolate import LinearNDInterpolator
S=os.environ['S']; sys.path.insert(0,S)
from posebake import cut
Q=512/816
# 座標以 816 格標示；chain = 起點關節→…→末端；sole = 腳跟、腳尖
R={'walker':dict(img='walker-stepA',
  farArm=[(505,300),(562,352),(628,335),(725,330)], nearArm=[(318,245),(205,262),(158,338),(122,415)],
  farLeg=[(340,455),(300,555),(212,630),(235,690)], farSole=[(192,645),(240,708)],
  nearLeg=[(405,462),(485,565),(545,668),(630,640)], nearSole=[(545,735),(650,640)],
  hip=(372,455), neck=(440,250), head=(470,90),
  torso=[(385,170),(400,262),(450,275),(495,262),(512,285),(498,350),(462,452),(380,468),(284,434),(300,300),(335,300),(332,212),(300,205)],
  headPoly=[(380,60),(560,60),(560,275),(490,275),(438,268),(400,235),(385,175)])}
def bez(t): t=np.clip(t,0,1); return t*t*(3-2*t)
def poly(p,sh): m=np.zeros(sh,np.uint8); cv2.fillPoly(m,[np.array([(x*Q,y*Q) for x,y in p],np.int32)],255); return m>0
def segd(px,py,a,b):
    a=np.array(a,float);b=np.array(b,float);d=b-a;t=np.clip(((px-a[0])*d[0]+(py-a[1])*d[1])/(d@d),0,1); return np.hypot(px-a[0]-t*d[0],py-a[1]-t*d[1])
def load(k):
    r=R[k]; f=f"{S}/pose/concept-pose-{r['img']}.ai.jpg"; full=np.array(Image.open(f).convert('RGB')); c=cut(f)
    # cut 會裁切，重建全幅透明度
    a=np.zeros(full.shape[:2],np.uint8); cc=np.array(c); res=cv2.matchTemplate(full,cc[...,:3][...],cv2.TM_SQDIFF); _,_,l,_=cv2.minMaxLoc(res); a[l[1]:l[1]+cc.shape[0],l[0]:l[0]+cc.shape[1]]=cc[...,3]
    g={n:[(x*Q,y*Q) for x,y in v] for n,v in r.items() if n in('farArm','nearArm','farLeg','nearLeg','farSole','nearSole')}; g.update({n:(r[n][0]*Q,r[n][1]*Q) for n in('hip','neck','head')})
    H,W=a.shape; yy,xx=np.mgrid[0:H,0:W]; T=poly(r['torso'],a.shape); HD=poly(r['headPoly'],a.shape)
    D={}
    for n in('farArm','nearArm','farLeg','nearLeg'):
        ch=g[n]; D[n]=np.min([segd(xx,yy,ch[i],ch[i+1]) for i in range(len(ch)-1)],0)
    ks=list(D); near=np.argmin([D[n] for n in ks],0); L={}
    for i,n in enumerate(ks):
        m=(near==i)&~HD
        j=g[n][0]; cap=np.hypot(xx-j[0],yy-j[1])<(30 if 'Leg' in n else 26)
        L[n]=(m&~T)|(cap&T&(near==i)) if 'Arm' in n else (m&~T)|(cap&~HD&(yy>j[1]-6))
    for n in('farArm','nearArm'):
        far=L[n]&(D[n]>r.get('armR',44)); L[n]&=~far; T|=far&~HD
        q,lb,st,_=cv2.connectedComponentsWithStats(L[n].astype(np.uint8)); 
        if q>2: b=1+int(np.argmax(st[1:,4])); T|=L[n]&(lb!=b)&~HD; L[n]&=lb==b
    j=g['nearArm'][0]; L['torso']=(T|((np.hypot(xx-j[0]-6,yy-j[1]-4)<19)&~HD)); L['head']=HD
    for n in L: # 去掉零星碎點
        q,lb,st,_=cv2.connectedComponentsWithStats((L[n]&(a>60)).astype(np.uint8)); L[n]&=~np.isin(lb,[i for i in range(1,q) if st[i,4]<140])
    out={}
    for n,m in L.items():
        q=(m*255).astype(np.uint8); q=cv2.GaussianBlur(q,(0,0),.6); out[n]=np.dstack([full,(q.astype(float)*a/255).astype(np.uint8)])
    return g,out
ang=lambda a,b: math.atan2(b[0]-a[0],b[1]-a[1])  # 0=朝下、正=往右
def limb(ch,base,angs):
    p=[np.array(base,float)]
    for i,t in enumerate(angs): l=math.dist(ch[i],ch[i+1]); p.append(p[-1]+l*np.array([math.sin(t),math.cos(t)]))
    return p
def warp(layer,ch,new,angs,size,wid=13,root=False):
    ys,xs=np.nonzero(layer[...,3]>3)
    if len(ys)==0: return np.zeros((size[1],size[0],4),np.float32)
    x0,x1,y0,y1=xs.min()-6,xs.max()+7,ys.min()-6,ys.max()+7; gx,gy=np.meshgrid(np.arange(x0,x1,4.),np.arange(y0,y1,4.)); P=np.stack([gx.ravel(),gy.ravel()],1)
    n=len(angs); s=[np.ones(len(P))]
    for i in range(1,n):
        d1=np.subtract(ch[i],ch[i-1])/math.dist(ch[i],ch[i-1]); d2=np.subtract(ch[i+1],ch[i])/math.dist(ch[i+1],ch[i]); b=d1+d2; b/=np.linalg.norm(b)
        s.append(s[-1]*bez(((P-ch[i])@b)/(2*wid)+.5))
    if root: # 大腿根部與骨盆柔性相接
        d1=np.subtract(ch[1],ch[0])/math.dist(ch[1],ch[0]); s[0]=bez(((P-ch[0])@(d1*.55+np.array([0,.45])))/40+.35); s[1:]=[np.minimum(v,s[0]) for v in s[1:]]
    s.append(np.zeros(len(P))); out=(1-s[0])[:,None]*(P-ch[0]+new[0])
    for i in range(n):
        w=s[i]-s[i+1]; r=ang(ch[i],ch[i+1]); d=angs[i]-r; c,q=math.cos(d),math.sin(d); v=P-ch[i]
        out+=w[:,None]*(np.stack([v[:,0]*c+v[:,1]*q,-v[:,0]*q+v[:,1]*c],1)+new[i])
    lay=np.array(layer,np.float32); lay[...,:3]*=lay[...,3:]/255
    ox0,oy0=np.floor(out.min(0)).astype(int); ox1,oy1=np.ceil(out.max(0)).astype(int); ox0,oy0=max(0,ox0),max(0,oy0); ox1,oy1=min(size[0],ox1),min(size[1],oy1); res=np.zeros((size[1],size[0],4),np.float32)
    # 逐三角形貼圖（網格順序）
    h,w=gx.shape; O=out.reshape(h,w,2); mx=np.full((size[1],size[0]),-1,np.float32); my=mx.copy(); al=cv2.dilate(layer[...,3],np.ones((11,11)))
    for i in range(h-1):
        for j in range(w-1):
            if not al[min(511,max(0,int(gy[i,j]+2))),min(511,max(0,int(gx[i,j]+2)))]: continue
            for t in(((0,0),(0,1),(1,0)),((1,1),(1,0),(0,1))):
                d=np.array([O[i+a,j+b] for a,b in t]); q=np.array([(gx[i+a,j+b],gy[i+a,j+b]) for a,b in t]); lo=np.floor(d.min(0)).astype(int); hi=np.ceil(d.max(0)).astype(int)+1
                lo=np.maximum(lo,0); hi=np.minimum(hi,size)
                if (hi<=lo).any(): continue
                M=np.array([d[1]-d[0],d[2]-d[0]]).T; dt=np.linalg.det(M)
                if abs(dt)<1e-6: continue
                X,Y=np.meshgrid(np.arange(lo[0],hi[0]),np.arange(lo[1],hi[1])); uv=np.linalg.inv(M)@np.stack([X.ravel()-d[0,0],Y.ravel()-d[0,1]]); ok=(uv[0]>=-.02)&(uv[1]>=-.02)&(uv.sum(0)<=1.02)
                sr=q[0][:,None]+np.array([q[1]-q[0],q[2]-q[0]]).T@uv; mx[Y.ravel()[ok],X.ravel()[ok]]=sr[0][ok]; my[Y.ravel()[ok],X.ravel()[ok]]=sr[1][ok]
    return cv2.remap(lay,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0)
def rot(p,o,n,t): v=np.subtract(p,o); c,s=math.cos(t),math.sin(t); return np.array(n)+np.array([v[0]*c+v[1]*s,-v[0]*s+v[1]*c])
d=math.radians
def curve(ph,keys): # 週期插值
    ph%=1; ks=sorted(keys); xs=[k[0] for k in ks]; ys=[k[1] for k in ks]; X=[xs[-1]-1]+xs+[xs[0]+1]; Y=[ys[-1]]+ys+[ys[0]]
    i=max(j for j in range(len(X)-1) if X[j]<=ph); t=(ph-X[i])/(X[i+1]-X[i]); return Y[i]+(Y[i+1]-Y[i])*float(bez(t))
def legpose(ph,A=1): # ph 0 = 前腳著地
    th=curve(ph,[(0,25),(.25,4),(.5,-22),(.62,-18),(.8,14),(.93,27)])*A; fl=curve(ph,[(0,5),(.12,13),(.3,6),(.5,16),(.68,54),(.85,26)]); so=curve(ph,[(0,16),(.1,0),(.38,0),(.55,-34),(.7,-40),(.88,8)]); return th,fl,so
def pose(g,st):
    """st：hipx,hipy 位移；lean 身體傾角；head；legs/arms 絕對角度（度）"""
    hip=np.array([256,280.])+st.get('hip',(0,0)); ln=d(st['lean']); N={}
    N['torso']=([g['hip'],g['neck']],[hip],[ang(g['hip'],g['neck'])-ln]); nk=rot(g['neck'],g['hip'],hip,-ln)
    N['head']=([g['neck'],g['head']],[nk],[ang(g['neck'],g['head'])-d(st['head'])])
    for s in('far','near'):
        L=g[s+'Leg']; th,fl,so=st[s+'Leg']; b=hip+np.subtract(L[0],g['hip']); sr=math.atan2(-(g[s+'Sole'][1][1]-g[s+'Sole'][0][1]),g[s+'Sole'][1][0]-g[s+'Sole'][0][0]); fr=ang(L[2],L[3]); a=[d(th),d(th-fl),fr+(d(so)-sr)]
        N[s+'Leg']=(L,limb(L,b,a),a); N[s+'Sole']=[rot(p,L[2],N[s+'Leg'][1][2],a[2]-fr) for p in g[s+'Sole']]
        A=g[s+'Arm']; ab=rot(A[0],g['hip'],hip,-ln); aa=[d(v) for v in st[s+'Arm']]; N[s+'Arm']=(A,limb(A,ab,aa),aa)
    return N
G=470
def render(g,lay,st):
    N=pose(g,st)
    if st.get('ground',True):
        y=max(p[1] for s in('far','near') for p in N[s+'Sole']); st=dict(st,hip=(st.get('hip',(0,0))[0],st.get('hip',(0,0))[1]+G-y)); N=pose(g,st)
    out=np.zeros((512,620,4),np.float32)
    for n in('farArm','farLeg','nearLeg','torso','head','nearArm'):
        ch,nw,a=N[n]; nw=[np.array(p)+(54,0) for p in nw]; im=warp(lay[n],ch,nw,a,(620,512),root='Leg' in n); al=im[...,3:]/255; out=out*(1-al)+im
    if st.get('roll'):
        M=cv2.getRotationMatrix2D((310-40,G),st['roll'],1); M[1,2]+=st.get('drop',0); M[0,2]+=st.get('dx',0); out=cv2.warpAffine(out,M,(620,512)); yy=np.nonzero(out[...,3].max(1)>40)[0].max(); out=np.roll(out,int(round((G+4-yy)*min(1,st['roll']/30))),0)
    al=np.maximum(out[...,3:],1)/255; o=out.copy(); o[...,:3]=np.clip(out[...,:3]/al,0,255); return Image.fromarray(o.clip(0,255).astype(np.uint8),'RGBA')
mix=lambda a,b,t:{k:(tuple(x+(y-x)*t for x,y in zip(a[k],b[k])) if isinstance(a[k],tuple) else a[k]+(b[k]-a[k])*t) for k in a}
def walk(p):
    c=math.cos(2*math.pi*p); s=math.sin(2*math.pi*p); s2=math.sin(4*math.pi*p+.6)
    return dict(lean=6+1.8*s2,head=2.5*math.sin(4*math.pi*p-.5)+3,farLeg=legpose(p+.5),nearLeg=legpose(p),nearArm=(-12-20*c,6-15*c-5*s,14-13*c-8*s),farArm=(48+9*c,78+7*c+3*s,86+5*c+6*s))
IDLE=dict(lean=5.,head=4.,farLeg=(-8.,8.,0.),nearLeg=(9.,8.,0.),nearArm=(-8.,10.,16.),farArm=(40.,66.,72.))
BITE0=dict(lean=-5.,head=-9.,farLeg=(-18.,14.,-8.),nearLeg=(16.,14.,0.),nearArm=(-30.,25.,45.),farArm=(30.,80.,95.))
BITE1=dict(lean=25.,head=8.,farLeg=(-30.,10.,-26.),nearLeg=(33.,34.,0.),nearArm=(56.,72.,74.),farArm=(82.,97.,92.))
def E(t): return float(bez(t))
def bite(i): # 10 格：後仰蓄力→撲出→收回
    u=i/9
    if u<.35: a=mix(IDLE,BITE0,E(u/.35)); a['hip']=(-10*E(u/.35),0)
    elif u<.6: t=((u-.35)/.25)**1.6; a=mix(BITE0,BITE1,t); a['hip']=(-10+32*t,0)
    else: t=E((u-.6)/.4)*.8; a=mix(BITE1,IDLE,t); a['hip']=(22*(1-t),0)
    return a
LIMP=dict(lean=0.,head=-6.,farLeg=(12.,24.,-10.),nearLeg=(6.,4.,-22.),nearArm=(-34.,-14.,-4.),farArm=(30.,14.,4.))
HITB=dict(lean=-14.,head=-22.,farLeg=(4.,34.,0.),nearLeg=(24.,30.,10.),nearArm=(-62.,-20.,10.),farArm=(96.,110.,112.))
def fall(i): # 12 格：被擊退→向後倒→彈一下→不動
    u=i/11
    if u<.25: a=mix(IDLE,HITB,E(u/.25)); return a
    t=min(1,(u-.25)/.5); a=mix(HITB,LIMP,E(t)); r=88*t*t; 
    if u>.75: r=88-5*math.sin((u-.75)/.25*math.pi)*(1 if u<.95 else 0)
    a['roll']=r; a['drop']=-18*t*t; a['dx']=175*t*t; return a
def idle(i): c=math.sin(2*math.pi*i/8); a=dict(IDLE); a['lean']=5+1.4*c; a['head']=4+2*math.sin(2*math.pi*i/8-.8); a['nearArm']=(-8+2*c,10+3*c,16+3*c); a['farArm']=(40+2.5*c,66+3*c,72+4*c); return a
SET=[('w',16,lambda i:walk(i/16)),('b',10,bite),('f',12,fall),('i',8,idle)]
def job(a):
    k,n,i=a; global CK
    if CK is None or CK[0]!=k: CK=(k,)+load(k)
    render(CK[1],CK[2],dict((q[0],q[2]) for q in SET)[n](i)).save(f'{S}/rf/{k}/{n}{i:02d}.png')
CK=None
if __name__=='__main__':
    from multiprocessing import Pool
    k=sys.argv[1]; os.makedirs(f'{S}/rf/{k}',exist_ok=True); J=[(k,n,i) for n,c,_ in SET for i in range(c)]
    with Pool(min(4,os.cpu_count())) as p: p.map(job,J)
    t=Image.new('RGB',(12*206,5*170),'#4a4038'); y=0
    for n,c,_ in SET:
        for i in range(c): q=Image.open(f'{S}/rf/{k}/{n}{i:02d}.png').resize((206,170),Image.LANCZOS); t.paste(q,(i%12*206,(y+i//12)*170),q)
        y+=-(-c//12)
    t.save(f'{S}/rf-{k}.png')
