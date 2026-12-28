from pathlib import Path
from subprocess import run
import math,sys
dst=Path('out')
root=Path('out')
font='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
def shots(side,field):return sorted((root/side/field).glob('*.png'))
def sheet(a,b,name):
 return f"[{a}][{b}]hstack=inputs=2,pad=1920:598:0:58:0x0a121c,drawbox=x=959:y=58:w=2:h=540:c=0x354759:t=fill,drawtext=fontfile={font}:text='BEFORE':x=24:y=17:fontsize=24:fontcolor=0xf0c28b,drawtext=fontfile={font}:text='{name}':x=(w-text_w)/2:y=14:fontsize=28:fontcolor=white,drawtext=fontfile={font}:text='AFTER':x=w-text_w-24:y=17:fontsize=24:fontcolor=0x81e3e0"
def do(command):run(['ffmpeg','-nostdin','-y','-v','error','-filter_complex_threads','1',*command],check=True)
def make(field,name,start,end,at):
 files=[shots(s,field) for s in ['old','new']]
 def shot(fs,t):return min(fs,key=lambda p:abs(int(p.stem)-round(t*1000)))
 still=[shot(f,at) for f in files]
 print(field,name,start,end,at,still,flush=True)
 args=[]
 for p in still:args+=['-threads','1','-i',str(p)]
 do([*args,'-filter_complex',sheet('0:v','1:v',name),'-frames:v','1','-threads','1',str(dst/(field+'.png'))])
 raw=[]
 for i,records in enumerate(files):
  listing=root/(field+str(i)+'.txt')
  listing.write_text(''.join('file '+str(shot(records,step/4).resolve())+'\n' for step in range(round(start*4),round(end*4))))
  raw+=['-threads','1','-f','concat','-safe','0','-i',str(listing)]
 do([*raw,'-filter_complex',sheet('0:v','1:v',name+'   /   4x · sampled')+' ,settb=1/16,setpts=N,fps=16,format=yuv420p','-c:v','libx264','-preset','veryfast','-crf','15','-threads','2',str(root/(field+'.mp4'))])
if __name__=='__main__':
 for entry in [('deep','Deep field',8,52,22),('ice','Ice field',6,43,26),('fog','Grey fog',6,44,31)]:
  if len(sys.argv)==1 or entry[0] in sys.argv[1:]: make(*entry)
 if 'skipjoin' in sys.argv:sys.exit(0)
 concat = root/'join.txt'
 concat.write_text('file deep.mp4\nfile ice.mp4\nfile fog.mp4\n')
 do(['-f','concat','-i',str(concat),'-c','copy','-movflags','+faststart',str(dst/'field-sight.mp4')])
