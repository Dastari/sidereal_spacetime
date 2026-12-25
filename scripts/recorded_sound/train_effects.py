"""Edit the project's CC0 library masters into ship r004 or r005.
Usage: train_effects.py LIBRARY OUTPUT [r004|r005]
 No generated layers."""
import json,hashlib,subprocess,sys
from pathlib import Path
import numpy as np, soundfile as sf
from kit import SR,hp,lp,fade,norm,speed,db,tidy,bed,finish,loud,pad
root=Path(sys.argv[1]); out=Path(sys.argv[2])
revision = sys.argv[3] if len(sys.argv) > 3 else "r004"
assert revision in ("r004", "r005")
public=out/revision; preview=out/'listen'
for d in (public,preview):d.mkdir(exist_ok=True,parents=True)
catalogue={}; used={}; credits={}; ledger={}
for group in 'doors world ui mining body freight shields energy industry'.split():
 d=json.loads((root/group/'Sources.json').read_text())
 for take in d['sounds']:
  catalogue.setdefault(take['id'][:-3],[]).append((group,take))
 credits.update(d['recordings'])
# Duration, maximum momentary loudness, main material, response, response delay, pitch ratio, low pass.
jobs={
'rock-beam':(0,-26,'cut-rock','cut-metal',0,.81,3200),
'vein-break':(1.44,-20,'crack','breakaway',.055,.77,4700),
'ore-catch':(.8,-23,'take-ore','tractor-catch',.042,.88,2900),
'hold-full':(.64,-23,'locked','refuse',.165,.82,2800),
'builder-fly':(0,-29,'drone-flight','tractor-hold',0,.84,2000),
'builder-clamp':(.77,-23,'cargo-unlock','locked',.095,.9,2700),
'builder-weld':(0,-27,'cut-metal','cut-ice',0,.91,4200),
'builder-place':(1.15,-22,'plate','crate',.087,.82,3100),
'builder-finished':(1.22,-23,'cargo-sealed','confirm',.47,.94,3700),
'hologram-hold':(0,-35,'field-idle','beam-loop',0,.87,1300),
'hologram-open':(.75,-28,'open','field-raise',.026,.91,3300),
'hologram-solid':(.72,-24,'craft','impact-polymer',.09,.79,2700),
'hatch-refused':(.75,-22,'refused','locked',.08,.87,2600),
'quest-accept':(.62,-24,'equip','confirm',.108,.88,3800),
'quest-step':(.38,-26,'tab','press',.06,.81,3200),
'quest-done':(.95,-23,'level','snap',.32,.87,3600),
'hull-breach':(1.53,-19,'blast-small','leak-start',.07,.79,4200),
'hull-air':(0,-26,'leak-run','cargo-travel',0,.92,4300),
'part-lost':(1.67,-20,'frame','breakaway',.1,.77,3800),
'hull-patch':(.95,-23,'patch','leak-stop',.27,.9,3700),
'item-titanium':(.51,-25,'move-hard','plate',.015,.83,2700),
'item-mineral':(.55,-25,'move-ore','impact-stone',.035,.81,3400),
'item-composite':(.46,-26,'move-hard','impact-polymer',.02,.96,2900),
'item-crystal':(.54,-26,'move-glass','impact-ice',.02,.8,3500)}
if revision == "r005":
    # A short loaded motor stroke, then a much smaller fracture for a single chip.
    jobs = {
        "cutter-bite": (.74, -23, "cutter-start", "impact-stone", .091, .91, 4100),
        "ore-split": (.62, -25, "impact-stone", "crack", .028, 1.08, 3700),
    }
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
def get(key,v):
 options=catalogue[key]
 group,row=options[v%len(options)]
 file=row['id']+'.wav';path=root/group/file
 assert sha(path)==row['files'][file]['sha256']
 x,r=sf.read(path,always_2d=True); assert r==SR
 used[group+'/'+file]=dict(sha256=sha(path),sources=row['sources'])
 return x.mean(axis=1),group+'/'+file
def render(name,args):
 dur,target,a,b,delay,rate,top=args
 takes=[]; edits=[]
 for i in range(4):
  ratio=rate*[1,.93,1.065,.97][i]
  length=dur if dur else 5
  x=np.zeros(round(length*SR));layers=[]
  for key,t,g,p,v in [(a,0,0,ratio,i),(b,delay*[1,.86,1.14,.94][i],[-6,-4,-7,-5][i],ratio*[.89,1.04,.94,.83][i],i+1)]:
   y,src=get(key,v); y=speed(y,p)
   if not dur:
    y=np.roll(y,round((.57*i+.21*v)*SR))
    y=np.resize(y,len(x))
   start=round(t*SR);y=y[:len(x)-start]
   y=tidy(lp(hp(y,41),top),2.25)
   if dur:y=fade(y,.002,min(.09,len(y)/SR*.23))
   x[start:start+len(y)]+=norm(y)*db(g)
   layers.append(dict(file=src,offset=round(t,5),speed=round(p,6),gain=g))
  edits.append(layers)
  takes.append(x if not dur else finish(x,target,mono=True,fo=min(.075,dur*.14)))
 if not dur:
  # Crossfade four different passes, including the final wrap.
  x=takes[0]
  for y in takes[1:]:
   angle=np.linspace(0,np.pi/2,SR)
   x=np.r_[x[:-SR],x[-SR:]*np.cos(angle)+y[:SR]*np.sin(angle),y[SR:]]
  y=bed(x,target).mean(axis=1)
  assert len(y)==16*SR
  y=np.r_[y[-4800:],y,y[:4800]]
 else:y=np.concatenate(takes)
 count=4 if dur else 1
 row=dict(count=count,frames=len(y)//count,channels=1)
 for ext,codec,rate in [('opus','libopus',72 if dur else 56),('mp3','libmp3lame',80 if dur else 64),('preview','libmp3lame',160)]:
  dest=preview/(name+'.mp3') if ext=='preview' else public/(name+'.'+ext)
  sample=y[4800:-4800] if not dur and ext=='preview' else y
  subprocess.run(['ffmpeg','-nostdin','-v','error','-y','-f','f32le','-ac','1','-ar','48000','-i','-','-map_metadata','-1','-threads','1','-c:a',codec,'-b:a',str(rate)+'k','-fflags','+bitexact','-flags:a','+bitexact',str(dest)],input=sample.astype('<f4').tobytes(),check=True)
  if ext!='preview':row[ext]=dict(sha256=sha(dest),bytes=dest.stat().st_size)
 ledger[name]=dict(loop=not dur,target=target,lowpass=top,layers=edits,preview=sha(dest))
 return row
if __name__=='__main__':
 for args in jobs.values():assert args[2] in catalogue and args[3] in catalogue,args
 bank={}
 for k,v in jobs.items():
  bank[k]=render(k,v);print(k,bank[k]['opus']['bytes'],flush=True)
 (public/'bank.json').write_text(json.dumps(bank,indent=2)+'\n')
 doc=dict(origin='Sidereal recorded effects library. See Systems/Audio/Sound Library.',changes='Select mono passages from credited WAVs, slow or speed up, filter, reduce ringing, mix transients and room tails, match library levels. Four distinct cuts per action. Four overlapping passes per loop and 100 ms guards.',files=ledger,masters=used,recordings={k:{a:credits[k][a] for a in ('id','page','licence','author','sha256')} for k in sorted(set(s for x in used.values() for s in x['sources']))})
 (out/'Sources.json').write_text(json.dumps(doc,indent=2)+'\n')
