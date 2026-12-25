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
 'night':dict(img='night-rig5',style='swing',farArm=[(508,322),(535,385),(645,412),(735,430)],nearArm=[(330,252),(232,285),(160,350),(95,420)],farLeg=[(345,445),(325,560),(195,620),(200,690)],farSole=[(182,695),(265,700)],nearLeg=[(425,460),(508,535),(542,665),(645,640)],nearSole=[(545,703),(655,645)],hip=(385,440),neck=(465,265),head=(510,110),
  torso=[(300,228),(385,200),(430,190),(448,225),(470,300),(490,325),(505,280),(520,285),(548,345),(535,342),(515,362),(500,362),(480,415),(450,410),(444,432),(462,446),(440,470),(424,482),(446,540),(440,568),(425,542),(410,570),(395,545),(380,572),(366,535),(376,490),(355,446),(300,520),(295,540),(275,540),(265,520),(245,535),(225,510),(200,492),(240,440),(212,438),(250,395),(290,370),(330,295),(358,300),(345,270),(355,262),(325,245)],
  headPoly=[(405,135),(450,132),(505,100),(560,115),(605,180),(605,270),(575,310),(540,312),(505,275),(485,322),(462,270),(445,215)]),
 'breaker':dict(img='breaker-rig5',style='hammer',armR=60,bh=106,fill=[([(340,205),(400,200),(412,250),(408,310),(350,325),(330,300)],(158,84,45))],farArm=[(508,310),(515,385),(585,435),(625,465)],nearArm=[(362,250),(262,300),(255,425),(255,490)],farLeg=[(365,480),(345,575),(255,640),(270,700)],farSole=[(240,718),(318,708)],nearLeg=[(420,480),(505,550),(530,655),(620,655)],nearSole=[(525,712),(632,665)],hip=(395,465),neck=(455,245),head=(515,105),
  torso=[(335,205),(420,165),(440,185),(470,260),(492,318),(505,278),(520,290),(524,335),(500,364),(488,400),(465,425),(477,452),(440,465),(380,458),(302,425),(328,365),(325,325),(350,318),(402,300),(405,240),(385,205),(355,197)],
  headPoly=[(430,170),(445,150),(440,110),(510,85),(570,110),(612,190),(592,270),(565,302),(530,298),(500,275),(490,318),(465,265),(440,205)]),
 'climber':dict(img='climber-rig5',style='crawl',wid=30,bh=82,erase=(704,232,760,278),bgcut=1,fill=[([(440,398),(545,385),(545,426),(470,440),(440,440)],(39,113,111)),([(445,300),(545,300),(545,386),(440,399)],(66,176,170))],line=[(440,447,545,425)],line_nearLeg=[(358,448,322,450),(322,450,306,468),(306,468,262,510),(262,510,230,545)],line_farLeg=[(285,528,222,552),(222,552,205,530),(205,530,225,492),(225,492,262,455)],
  part=dict(nearLeg=[(310,300),(240,325),(214,400),(188,455),(155,455),(148,475),(75,475),(65,645),(190,645),(188,585),(156,535),(185,553),(230,545),(262,508),(306,466),(322,448),(360,446),(350,380)],
   farLeg=[(322,448),(306,466),(262,508),(230,545),(208,535),(208,590),(290,590),(288,528),(322,536),(370,452),(360,446)],
   nearArm=[(452,350),(466,312),(500,296),(530,312),(543,345),(538,380),(541,436),(545,470),(592,503),(655,540),(692,556),(720,582),(727,628),(705,660),(618,662),(615,600),(480,522),(463,490),(470,440),(448,424),(456,380)],
   farArm=[(549,398),(592,338),(610,412),(604,430),(655,500),(730,528),(754,552),(752,614),(726,614),(722,586),(692,556),(655,540),(592,503),(552,455),(542,432)]),
  fill_farLeg=[([(285,350),(365,350),(368,455),(325,532),(285,528),(222,552),(205,530),(225,492),(262,455)],(27,27,41))],fill_farArm=[([(540,325),(594,340),(594,372),(552,398),(540,400)],(38,110,112))],farArm=[(562,335),(575,465),(650,530),(730,590)],nearArm=[(497,335),(490,480),(625,570),(680,635)],farLeg=[(322,375),(305,500),(225,545),(265,562)],farSole=[(240,580),(275,565)],nearLeg=[(275,365),(200,490),(110,520),(150,615)],nearSole=[(85,615),(170,615)],hip=(320,365),neck=(560,290),head=(630,180),
  torso=[(300,318),(320,305),(345,312),(450,265),(540,258),(552,262),(570,370),(540,398),(538,430),(530,415),(538,360),(530,320),(500,298),(465,315),(452,345),(458,380),(452,420),(468,432),(400,452),(355,445),(320,400),(303,355)],
  headPoly=[(552,262),(560,190),(625,165),(690,195),(704,232),(706,278),(714,300),(690,355),(660,362),(620,338),(572,352)])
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
    if r.get('erase'): x0,y0,x1,y1=[int(v*Q) for v in r['erase']]; a[y0:y1,x0:x1]=0
    if r.get('bgcut'): f=full.astype(int); a[(f.max(2)-f.min(2)<11)&(f.min(2)>185)&(f.max(2)<222)]=0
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
    for n,pts in r.get('part',{}).items(): L[n]=poly(pts,a.shape)&~HD&(~T if 'Leg' in n else True)
    if 'part' in r: L['torso']=T
    for n in L: # 去掉零星碎點
        q,lb,st,_=cv2.connectedComponentsWithStats((L[n]&(a>60)).astype(np.uint8)); L[n]&=~np.isin(lb,[i for i in range(1,q) if st[i,4]<140])
    out={}
    for n,m in L.items():
        src=full; al=a
        fl=r.get('fill',[]) if n=='torso' else r.get('fill_'+n,[])
        for pts,col in fl: f=poly(pts,a.shape)&~HD&~(T if n=='torso' else m); src=src.copy(); src[f]=col; m=m|f; al=np.where(f,255,al)
        if r.get('line_'+n if n!='torso' else 'line'):
            for x0,y0,x1,y1 in r['line_'+n if n!='torso' else 'line']: src=src.copy(); al=al.copy(); q0=np.zeros(a.shape,np.uint8); cv2.line(q0,(int(x0*Q),int(y0*Q)),(int(x1*Q),int(y1*Q)),255,4,cv2.LINE_AA); src[q0>90]=(5,5,8); al[q0>90]=255; m=m|(q0>90)
        q=(m*255).astype(np.uint8); q=cv2.GaussianBlur(q,(0,0),.6); out[n]=np.dstack([src,(q.astype(float)*al/255).astype(np.uint8)])
    return g,out
def hammer(): # 從第一張底圖取下大鎚：轉成水平、補滿被腿遮住的握柄；回傳貼圖與握點
    im=cv2.resize(np.array(Image.open(f'{S}/pose/concept-pose-breaker-rig.ai.jpg').convert('RGB')),(816,816),interpolation=cv2.INTER_AREA)
    t=math.degrees(math.atan2(558-405,618-130)); M=cv2.getRotationMatrix2D((130,405),t,1); r=cv2.warpAffine(im,M,(900,816),flags=cv2.INTER_CUBIC)
    def cutp(pts): m=np.zeros(r.shape[:2],np.uint8); cv2.fillPoly(m,[np.array(pts,np.int32)],255); return np.dstack([r,m])[320:458]
    kn=cutp([(113,408),(118,390),(135,383),(150,387),(196,389),(196,433),(150,431),(135,434),(119,426)])[:,112:194]
    hd=cutp([(640,368),(695,325),(753,335),(763,420),(733,447),(690,452),(646,440),(640,420)])[:,638:766]; w=165
    o=np.zeros((138,82+w+128,4),np.uint8); o[74:112,82:82+w+8]=cv2.resize(np.dstack([r,np.full(r.shape[:2],255,np.uint8)])[394:432,300:390],(w+8,38)); o[:,:82]=kn; k=hd[...,3]>0; o[:,82+w:][k]=hd[k]
    o[...,3]=cv2.GaussianBlur(o[...,3],(0,0),.7); f=Q*.86; return cv2.resize(o,None,fx=f,fy=f,interpolation=cv2.INTER_AREA),(100*f,91*f)
HM=None
ang=lambda a,b: math.atan2(b[0]-a[0],b[1]-a[1])  # 0=朝下、正=往右
def limb(ch,base,angs):
    p=[np.array(base,float)]
    for i,t in enumerate(angs): l=math.dist(ch[i],ch[i+1]); p.append(p[-1]+l*np.array([math.sin(t),math.cos(t)]))
    return p
LEGW=[13]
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
        w=s[i]-s[i+1]; r=ang(ch[i],ch[i+1]); d=(angs[i]-r+math.pi)%(2*math.pi)-math.pi; v=P-ch[i]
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
        L=g[s+'Leg']; th,fl,so=st[s+'Leg']; b=hip+np.subtract(L[0],g['hip']); sr=math.atan2(-(g[s+'Sole'][1][1]-g[s+'Sole'][0][1]),g[s+'Sole'][1][0]-g[s+'Sole'][0][0]); fr=ang(L[2],L[3]); a=[d(th),d(fl),d(so)] if st.get('abs') else [d(th),d(th-fl),fr+(d(so)-sr)]
        N[s+'Leg']=(L,limb(L,b,a),a); N[s+'Sole']=[rot(p,L[2],N[s+'Leg'][1][2],a[2]-fr) for p in g[s+'Sole']]
        A=g[s+'Arm']; ab=rot(A[0],g['hip'],hip,-ln); aa=[d(v) for v in st[s+'Arm']]; N[s+'Arm']=(A,limb(A,ab,aa),aa)
    return N
G=470; CWD,CHT,OX,OY=700,600,94,84  # 畫布與位移，腳底在 G+OY
def render(g,lay,st):
    N=pose(g,st)
    if st.get('ground',True):
        y=max(p[1] for s in('far','near') for p in N[s+'Sole']); st=dict(st,hip=(st.get('hip',(0,0))[0],st.get('hip',(0,0))[1]+G-y)); N=pose(g,st)
    out=np.zeros((CHT,CWD,4),np.float32)
    for n in('farArm','farLeg','nearLeg','torso','head','nearArm'):
        if n=='nearArm' and 'prop' in st:
            global HM
            if HM is None: HM=hammer()
            hi,(gx,gy)=HM; w=N['nearArm'][1]; h=(w[2]+w[3])/2+(OX,OY); t=d(90-st['prop']); c_,s_=math.cos(t),math.sin(t)
            M=np.array([[c_,-s_,h[0]-c_*gx+s_*gy],[s_,c_,h[1]-s_*gx-c_*gy]]); q=hi.astype(np.float32); q[...,:3]*=q[...,3:]/255
            im=cv2.warpAffine(q,M,(CWD,CHT),flags=cv2.INTER_LINEAR); al=im[...,3:]/255; out=out*(1-al)+im
        ch,nw,a=N[n]; nw=[np.array(p)+(OX,OY) for p in nw]; im=warp(lay[n],ch,nw,a,(CWD,CHT),wid=LEGW[0] if 'Leg' in n else 13,root='Leg' in n,arm=-d(st['lean']) if 'Arm' in n else None); al=im[...,3:]/255; out=out*(1-al)+im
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
# 破壞者：單手拖鎚走路、掄過頭頂砸下
HB0=dict(lean=-8.,head=-6.,farLeg=(-14.,14.,-6.),nearLeg=(16.,16.,0.),nearArm=(-122.,-160.,-166.),farArm=(44.,80.,86.),prop=-104.)
HB1=dict(lean=24.,head=6.,farLeg=(-30.,10.,-26.),nearLeg=(33.,34.,0.),nearArm=(-300.,-286.,-282.),farArm=(30.,62.,70.),prop=-284.)
HI=dict(IDLE,nearArm=(-24.,-4.,2.),farArm=(16.,48.,56.),prop=-52.)
def hwalk(p):
    a=gait(p,'swing'); c=math.cos(2*math.pi*p); a['nearArm']=(-24-9*c,-5-7*c,2-6*c); a['prop']=-54-7*c; return a
def hbite(i):
    u=i/9
    if u<.4: t=E(u/.4); a=mix(HI,HB0,t); a['hip']=(-12*t,0)
    elif u<.62: t=((u-.4)/.22)**1.5; a=mix(HB0,HB1,t); a['hip']=(-12+32*t,0)
    else: t=E((u-.62)/.38)*.9; a=mix(HB1,dict(HI,nearArm=tuple(v-360 for v in HI['nearArm']),prop=HI['prop']-360),t); a['hip']=(20*(1-t),0)
    return a
def hfall(i):
    a=fall(i); t=E(min(1,i/7)); a['prop']=-52+54*t; a['nearArm']=tuple(x+(y-x)*t for x,y in zip(HI['nearArm'],(-40.,-20.,-10.))); return a
def hidle(i): a=idle(i); c=math.sin(2*math.pi*i/8); a['nearArm']=(-24+1.5*c,-4+2*c,2+2*c); a['farArm']=(16+2*c,48+3*c,56+3*c); a['prop']=-52+1.5*c; return a
# 攀爬者：四肢爬行（手腳落點以反向運動學計算，座標為 816 格）
def ik(b,t,l1,l2,s):
    v=np.subtract(t,b); D=min(max(math.hypot(*v),abs(l1-l2)+1),l1+l2-.5); f=math.atan2(v[0],v[1]); al=math.acos(np.clip((l1*l1+D*D-l2*l2)/(2*l1*D),-1,1)); a=f+s*al
    k=np.array(b)+l1*np.array([math.sin(a),math.cos(a)]); w=np.array(b)+D*np.array([math.sin(f),math.cos(f)])-k; return math.degrees(a),math.degrees(math.atan2(w[0],w[1]))
CL={'nearArm':(-1,(502,625),575,40.,8.),'farArm':(-1,(535,648),535,50.,20.),'nearLeg':(1,(92,192),522,23.,-14.),'farLeg':(1,(188,262),550,68.,40.)} # 彎向、腳步前後範圍、手腕／腳踝高度、著地與抬起角度
def foot(n,p):
    s,(x0,x1),y,a0,a1=CL[n]; p%=1; m=.62
    if p<m: return (x1+(x0-x1)*p/m,y),a0
    u=(p-m)/(1-m); q=math.sin(math.pi*u); return (x0+(x1-x0)*E(u),y-46*q),a0+(a1-a0)*math.sin(math.pi*min(1,u*1.15))
def crawl(tg,lean=0.,head=0.,dx=0.,dy=0.):
    """tg：各肢（落點, 末節角度）或三個角度；dx,dy 身體位移（816 格）"""
    r=R['climber']; ln=d(lean); H=np.array(r['hip'])+(dx,dy); st=dict(lean=lean,head=head,ground=False,abs=1,hip=((dx-90)*Q,G-(650-r['hip'][1]-dy)*Q-280))
    for n,v in tg.items():
        if len(v)==3: st[n]=v; continue
        ch=r[n]; b=rot(ch[0],r['hip'],H,-ln) if 'Arm' in n else H+np.subtract(ch[0],r['hip']); a=ik(b,v[0],math.dist(ch[0],ch[1]),math.dist(ch[1],ch[2]),CL[n][0]); st[n]=(a[0],a[1],v[1])
    return st
PH={'nearArm':0,'farLeg':.06,'farArm':.5,'nearLeg':.56}
def cwalk(i): p=i/16; s=math.sin(4*math.pi*p); return crawl({n:foot(n,p+o) for n,o in PH.items()},lean=1.5*math.sin(2*math.pi*p),head=3*math.sin(4*math.pi*p-.7),dy=4*s)
REST={n:(((v[1][0]+v[1][1])/2,v[2]),v[3]) for n,v in CL.items()}
def cidle(i): s=math.sin(2*math.pi*i/8); return crawl(REST,lean=1.2*s,head=3*math.sin(2*math.pi*i/8-.8),dy=4*s)
def lim(st): return {n:st[n] for n in CL}
def cbite(i):
    u=i/9; A=crawl(REST); B=crawl(REST,lean=5,head=-6,dx=-38,dy=26); FT={n:REST[n] for n in('nearLeg','farLeg')}
    C=crawl(dict(FT,nearArm=(62.,84.,72.),farArm=(78.,88.,80.)),lean=-17,head=-4,dx=62,dy=-14)
    f=lambda a,b,t: dict(mix({k:v for k,v in a.items() if k not in('ground','abs')},{k:v for k,v in b.items() if k not in('ground','abs')},t),ground=False,abs=1)
    if u<.35: return f(A,B,E(u/.35))
    if u<.6: return f(B,C,((u-.35)/.25)**1.5)
    return f(C,A,E((u-.6)/.4)*.85)
def cfall(i):
    u=i/11; A=crawl(REST); B=crawl({n:((t[0]-14,t[1]),a) for n,(t,a) in REST.items()},lean=-13,head=-20,dx=-40,dy=-14)
    C=crawl(dict(nearArm=(52.,84.,84.),farArm=(62.,86.,88.),nearLeg=(-74.,-80.,-34.),farLeg=(-66.,-76.,-20.)),lean=9,head=16,dx=-8,dy=168)
    f=lambda a,b,t: dict(mix({k:v for k,v in a.items() if k not in('ground','abs')},{k:v for k,v in b.items() if k not in('ground','abs')},t),ground=False,abs=1)
    if u<.28: return f(A,B,E(u/.28))
    t=min(1,(u-.28)/.42); a=f(B,C,t*t)
    if u>.7: a['hip']=(a['hip'][0],a['hip'][1]-9*math.sin((u-.7)/.3*math.pi)*(u<.97))
    return a
STY={'hammer':dict(w=lambda i:hwalk(i/16),b=hbite,f=hfall,i=hidle),'crawl':dict(w=cwalk,b=cbite,f=cfall,i=cidle)}
SET=[('w',16,lambda i:gait(i/16,CUR)),('b',10,bite),('f',12,fall),('i',8,idle)]
def job(a):
    k,n,i=a; global CK
    if CK is None or CK[0]!=k: CK=(k,)+load(k)
    global CUR; CUR=R[k].get('style',''); LEGW[0]=R[k].get('wid',13)
    render(CK[1],CK[2],(STY[CUR] if CUR in STY else dict((q[0],q[2]) for q in SET))[n](i)).save(f'{S}/rf/{k}/{n}{i:02d}.png')
CK=None
FW,FH,FX,FY,BH=192,156,86,142,112 # 動作圖每格：寬、高、中心、腳底、站立身高（4 列：走路 16、撲咬 10、倒地 12、待機 8）
def sheet(k):
    im={(n,i):Image.open(f'{S}/rf/{k}/{n}{i:02d}.png') for n,c,_ in SET for i in range(c)}
    q=R[k].get('bh',BH)/(G+OY-im['i',0].getbbox()[1]); o=Image.new('RGBA',(FW*16,FH*4))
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
