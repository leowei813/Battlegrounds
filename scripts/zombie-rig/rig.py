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
R.update({
 'infected':dict(img='infected-stepA',farArm=[(515,310),(548,385),(615,390),(715,400)],nearArm=[(290,268),(185,280),(145,335),(120,405)],farLeg=[(305,465),(255,575),(165,600),(178,685)],farSole=[(130,645),(195,698)],nearLeg=[(410,470),(500,560),(585,645),(690,590)],nearSole=[(600,712),(712,585)],hip=(365,465),neck=(445,270),head=(460,60),
  torso=[(330,215),(430,300),(520,300),(500,335),(484,440),(440,478),(370,488),(290,462),(250,400),(270,330),(292,322),(300,232)],headPoly=[(290,222),(293,160),(350,140),(372,70),(450,35),(530,50),(590,110),(585,180),(545,305),(450,305),(400,262)]),
 'tank':dict(img='tank-stepA',farArm=[(552,300),(562,395),(650,390),(735,400)],nearArm=[(300,270),(165,300),(110,400),(135,465)],farLeg=[(330,455),(270,555),(235,625),(250,700)],farSole=[(195,700),(300,712)],nearLeg=[(440,460),(530,550),(555,640),(690,595)],nearSole=[(560,712),(700,600)],hip=(390,450),neck=(420,260),head=(490,110),armR=62,cap=44,style='swing',
  torso=[(330,170),(430,135),(430,250),(470,305),(535,305),(530,370),(495,440),(400,468),(290,440),(290,310),(330,300),(345,230),(318,180)],headPoly=[(425,130),(490,92),(565,140),(578,215),(545,305),(470,305),(428,240)]),
 'berserker':dict(img='berserker-stepA',farArm=[(540,330),(590,430),(650,450),(725,490)],nearArm=[(355,260),(225,275),(170,385),(180,450)],farLeg=[(345,475),(285,590),(145,640),(170,720)],farSole=[(118,695),(188,728)],nearLeg=[(440,475),(518,560),(572,690),(690,650)],nearSole=[(575,762),(700,680)],hip=(395,465),neck=(445,270),head=(500,110),cap=34,style='run',
  torso=[(400,215),(440,300),(530,310),(535,350),(470,420),(462,480),(390,484),(290,432),(325,380),(328,305),(392,305),(402,250)],headPoly=[(400,150),(480,60),(620,80),(625,240),(582,322),(500,330),(440,300),(430,222),(400,205)]),
 'mutant':dict(img='mutant-stepA',farArm=[(508,400),(560,430),(610,490),(650,550)],nearArm=[(312,318),(205,390),(165,480),(180,565)],farLeg=[(340,520),(320,610),(225,690),(320,730)],farSole=[(230,735),(335,738)],nearLeg=[(430,520),(500,590),(545,690),(640,620)],nearSole=[(560,745),(660,625)],hip=(390,510),neck=(410,280),head=(460,90),
  torso=[(375,268),(440,300),(470,365),(498,390),(484,440),(480,512),(400,530),(300,492),(316,440),(318,362),(338,335),(335,290)],headPoly=[(322,200),(332,110),(440,65),(565,115),(595,200),(562,378),(480,380),(440,310),(400,272),(345,250)]),
 'armored':dict(img='armored-stepA',farArm=[(520,315),(570,420),(640,395),(695,370)],nearArm=[(325,285),(215,330),(165,430),(160,470)],farLeg=[(330,500),(310,610),(185,640),(215,715)],farSole=[(160,700),(242,714)],nearLeg=[(350,480),(505,555),(575,660),(675,630)],nearSole=[(575,740),(690,620)],hip=(370,470),neck=(430,290),head=(470,100),style='swing',
  torso=[(375,228),(405,215),(430,300),(470,322),(520,292),(545,330),(502,332),(497,420),(467,500),(370,484),(282,458),(290,420),(298,335),(370,342),(382,280)],headPoly=[(342,172),(390,90),(470,60),(552,108),(590,195),(552,212),(537,292),(480,312),(422,262),(375,212)]),
 'exploder':dict(img='exploder-stepA',farArm=[(545,330),(600,350),(690,335),(750,345)],nearArm=[(300,272),(195,292),(110,335),(70,370)],farLeg=[(310,520),(290,610),(190,640),(210,715)],farSole=[(165,704),(252,714)],nearLeg=[(490,545),(560,570),(610,670),(700,600)],nearSole=[(615,722),(722,580)],hip=(400,530),neck=(430,230),head=(480,80),armR=52,
  torso=[(330,220),(390,205),(420,300),(520,300),(560,280),(562,340),(545,380),(548,500),(500,572),(400,582),(330,548),(238,515),(238,420),(270,335),(310,335),(328,260)],headPoly=[(390,100),(480,55),(565,100),(575,200),(545,300),(450,302),(400,242),(386,150)]),
 'screamer':dict(img='screamer-stepA',farArm=[(490,365),(540,410),(595,430),(640,460)],nearArm=[(360,298),(270,370),(215,450),(205,510)],farLeg=[(330,520),(290,610),(190,665),(225,735)],farSole=[(170,704),(244,742)],nearLeg=[(460,520),(510,600),(560,690),(650,650)],nearSole=[(565,745),(668,635)],hip=(390,470),neck=(430,290),head=(470,100),armR=36,
  torso=[(388,262),(420,335),(480,335),(492,362),(442,440),(525,535),(440,580),(340,602),(230,536),(330,400),(342,352),(395,335)],headPoly=[(400,80),(520,85),(572,180),(533,280),(528,362),(470,332),(430,372),(398,335),(396,262),(368,262),(290,300),(255,292),(300,205),(350,170)]),
})
def bez(t): t=np.clip(t,0,1); return t*t*(3-2*t)
def poly(p,sh): m=np.zeros(sh,np.uint8); cv2.fillPoly(m,[np.array([(x*Q,y*Q) for x,y in p],np.int32)],255); return m>0
def segd(px,py,a,b):
    a=np.array(a,float);b=np.array(b,float);d=b-a;t=np.clip(((px-a[0])*d[0]+(py-a[1])*d[1])/(d@d),0,1); return np.hypot(px-a[0]-t*d[0],py-a[1]-t*d[1])
def load(k):
    r=R[k]; f=f"{S}/pose/concept-pose-{r['img']}.ai.jpg"; full=np.array(Image.open(f).convert('RGB')); c=cut(f)
    # cut 會裁切，重建全幅透明度
    a=np.zeros(full.shape[:2],np.uint8); cc=np.array(c); res=cv2.matchTemplate(full,cc[...,:3][...],cv2.TM_SQDIFF); _,_,l,_=cv2.minMaxLoc(res); a[l[1]:l[1]+cc.shape[0],l[0]:l[0]+cc.shape[1]]=cc[...,3]
    if k=='mutant': # 偏藍的底圖拉回紫灰
        f2=full.astype(float); m=f2[...,2]>f2[...,1]*1.25; f2[m]*=[1.16,1.12,.86]; full=f2.clip(0,255).astype(np.uint8)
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
    j=g['nearArm'][0]; L['torso']=(T|((np.hypot(xx-j[0]-6,yy-j[1]-4)<r.get('cap',19))&~HD)); L['head']=HD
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
def warp(layer,ch,new,angs,size,wid=13,root=False,arm=None):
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
        w=s[i]-s[i+1]; r=ang(ch[i],ch[i+1]); d=angs[i]-r; v=P-ch[i]
        if arm is not None and i==0: # 肩膀：角度從身體逐漸過渡到上臂，輪廓連成弧線
            u=np.subtract(ch[1],ch[0])/math.dist(ch[1],ch[0]); d=arm+(d-arm)*bez((v@u+6)/min(56,math.dist(ch[1],ch[0])*.8))
        c,q=np.cos(d),np.sin(d)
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
G=470; CWD,CHT,OX,OY=700,560,94,44  # 畫布與位移，腳底在 G+OY
def render(g,lay,st):
    N=pose(g,st)
    if st.get('ground',True):
        y=max(p[1] for s in('far','near') for p in N[s+'Sole']); st=dict(st,hip=(st.get('hip',(0,0))[0],st.get('hip',(0,0))[1]+G-y)); N=pose(g,st)
    out=np.zeros((CHT,CWD,4),np.float32)
    for n in('farArm','farLeg','nearLeg','torso','head','nearArm'):
        ch,nw,a=N[n]; nw=[np.array(p)+(OX,OY) for p in nw]; im=warp(lay[n],ch,nw,a,(CWD,CHT),root='Leg' in n,arm=-d(st['lean']) if 'Arm' in n else None); al=im[...,3:]/255; out=out*(1-al)+im
    if st.get('roll'):
        M=cv2.getRotationMatrix2D((OX+216,G+OY),st['roll'],1); M[1,2]+=st.get('drop',0); M[0,2]+=st.get('dx',0); out=cv2.warpAffine(out,M,(CWD,CHT)); yy=np.nonzero(out[...,3].max(1)>40)[0].max(); out=np.roll(out,int(round((G+OY+4-yy)*min(1,st['roll']/30))),0)
    al=np.maximum(out[...,3:],1)/255; o=out.copy(); o[...,:3]=np.clip(out[...,:3]/al,0,255); return Image.fromarray(o.clip(0,255).astype(np.uint8),'RGBA')
mix=lambda a,b,t:{k:(tuple(x+(y-x)*t for x,y in zip(a[k],b[k])) if isinstance(a[k],tuple) else a[k]+(b[k]-a[k])*t) for k in a}
def walk(p,sty=''):
    c=math.cos(2*math.pi*p); s=math.sin(2*math.pi*p); s2=math.sin(4*math.pi*p+.6)
    return dict(lean=6+1.8*s2,head=2.5*math.sin(4*math.pi*p-.5)+3,farLeg=legpose(p+.5),nearLeg=legpose(p),nearArm=(-22-16*c,2-14*c-5*s,12-13*c-8*s),farArm=(48+9*c,78+7*c+3*s,86+5*c+6*s))
IDLE=dict(lean=5.,head=4.,farLeg=(-8.,8.,0.),nearLeg=(9.,8.,0.),nearArm=(-20.,4.,14.),farArm=(40.,66.,72.))
BITE0=dict(lean=-5.,head=-9.,farLeg=(-18.,14.,-8.),nearLeg=(16.,14.,0.),nearArm=(-30.,25.,45.),farArm=(30.,80.,95.))
BITE1=dict(lean=25.,head=8.,farLeg=(-30.,10.,-26.),nearLeg=(33.,34.,0.),nearArm=(34.,66.,72.),farArm=(82.,97.,92.))
def E(t): return float(bez(t))
def gait(p,sty):
    a=walk(p)
    if not sty: return a
    c=math.cos(2*math.pi*p); s=math.sin(2*math.pi*p); m=1.25 if sty=='run' else .8
    a['nearArm']=(-16-28*c*m,18-26*c*m+(26 if sty=='run' else 0),30-22*c*m+(34 if sty=='run' else 0)); a['farArm']=(12+34*c*m,48+26*c*m+(22 if sty=='run' else 0),58+22*c*m+(26 if sty=='run' else 0))
    if sty=='run': a['lean']+=10; a['farLeg']=legpose(p+.5,1.35); a['nearLeg']=legpose(p,1.35)
    return a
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
    a['roll']=r; a['drop']=-70*t*t; a['dx']=185*t*t; return a
def idle(i): c=math.sin(2*math.pi*i/8); a=dict(IDLE); a['lean']=5+1.4*c; a['head']=4+2*math.sin(2*math.pi*i/8-.8); a['nearArm']=(-20+2*c,4+3*c,14+3*c); a['farArm']=(40+2.5*c,66+3*c,72+4*c); return a
SET=[('w',16,lambda i:gait(i/16,CUR)),('b',10,bite),('f',12,fall),('i',8,idle)]
def job(a):
    k,n,i=a; global CK
    if CK is None or CK[0]!=k: CK=(k,)+load(k)
    global CUR; CUR=R[k].get('style','')
    render(CK[1],CK[2],dict((q[0],q[2]) for q in SET)[n](i)).save(f'{S}/rf/{k}/{n}{i:02d}.png')
CK=None
FW,FH,FX,FY,BH=192,156,86,142,112 # 動作圖每格：寬、高、中心、腳底、站立身高（4 列：走路 16、撲咬 10、倒地 12、待機 8）
def sheet(k):
    im={(n,i):Image.open(f'{S}/rf/{k}/{n}{i:02d}.png') for n,c,_ in SET for i in range(c)}
    q=BH/(G+OY-im['i',0].getbbox()[1]); o=Image.new('RGBA',(FW*16,FH*4))
    for r,(n,c,_) in enumerate(SET):
        for i in range(c):
            m=im[n,i].resize((round(CWD*q),round(CHT*q)),Image.LANCZOS); t=Image.new('RGBA',(FW,FH)); t.paste(m,(round(FX-(OX+216)*q),round(FY-(G+OY)*q))); o.paste(t,(i*FW,r*FH))
    os.makedirs(S+'/fine',exist_ok=True); o.save(f'{S}/fine/{k}.webp',quality=80,method=6,alpha_quality=80); print(k,os.path.getsize(f'{S}/fine/{k}.webp')//1024,'KB')
if __name__=='__main__':
    from multiprocessing import Pool
    k=sys.argv[1]; os.makedirs(f'{S}/rf/{k}',exist_ok=True); J=[(k,n,i) for n,c,_ in SET for i in range(c)]
    with Pool(min(4,os.cpu_count())) as p: p.map(job,J)
    sheet(k)
    t=Image.new('RGB',(12*206,5*170),'#4a4038'); y=0
    for n,c,_ in SET:
        for i in range(c): q=Image.open(f'{S}/rf/{k}/{n}{i:02d}.png').resize((206,165),Image.LANCZOS); t.paste(q,(i%12*206,(y+i//12)*170),q)
        y+=-(-c//12)
    t.save(f'{S}/rf-{k}.png')
