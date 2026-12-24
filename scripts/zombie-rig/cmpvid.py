import os,sys,subprocess
from PIL import Image,ImageDraw,ImageFont
S=os.environ['S']; K=sys.argv[1]; f=subprocess.run(['fc-list',':lang=zh','file'],capture_output=True,text=True).stdout.split(':')[0]; ft=ImageFont.truetype(f,24)
D=f'{S}/af/fine-{K}'; os.makedirs(D,exist_ok=True)
F={n+f'{i:02d}':Image.open(f'{S}/rf/{K}/{n}{i:02d}.png') for n,c in(('w',16),('b',10),('f',12),('i',8)) for i in range(c)}
old=Image.open(f'{S}/zsheet/{K}.webp').convert('RGBA'); O=[old.crop((i*248,0,i*248+248,216)) for i in range(5)]
seq=[('走路',f'w{i:02d}',[1,0,2,0][i//4]) for _ in range(3) for i in range(16)]+[('撲咬',f'b{i:02d}',3 if 3<=i<=7 else 0) for _ in range(3) for i in range(10)]+[('倒地',f'f{i:02d}',4 if i>2 else 0) for i in range(12)]+[('倒地','f11',4)]*12
def put(o,im,cx,gy,h,foot,body): k=h/body; m=im.resize((round(im.width*k),round(im.height*k)),Image.LANCZOS); o.paste(m,(round(cx-m.width/2),round(gy-foot*k)),m)
for n,(l,a,b) in enumerate(seq):
    o=Image.new('RGB',(1160,470),'#4a4038'); d=ImageDraw.Draw(o); d.rectangle((579,0,581,470),fill='#222'); d.text((14,10),'目前（5 格）',font=ft,fill='#fff'); d.text((596,10),'細緻版（46 格）',font=ft,fill='#ffca28'); d.text((470,10),l,font=ft,fill='#9ccc65')
    for x0,new in((0,0),(580,1)):
        for cx,gy,h in((200,420,300),(420,420,72),(500,420,44)):
            d.ellipse((x0+cx-h*.3,gy-h*.05,x0+cx+h*.3,gy+h*.05),fill='#2c2521'); put(o,F[a],x0+cx,gy,h,470,418) if new else put(o,O[b],x0+cx,gy,h,200,176)
    o.save(f'{D}/{n:03d}.jpg',quality=93)
subprocess.run(['ffmpeg','-framerate','16','-i',D+'/%03d.jpg','-c:v','libx264','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart','-loglevel','error','-y',f'{S}/{K}-fine.mp4'])
