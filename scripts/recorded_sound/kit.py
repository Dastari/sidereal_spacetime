"""Recorded sound kit: real recordings in, shaping only. There is no oscillator or noise generator here, on purpose.

Recordings are not in the repository. sources.json pins them; fetch.py puts them in $SIDEREAL_SOUND_WORK/raw.
"""
import os,subprocess
from pathlib import Path
from functools import lru_cache
import numpy as np
from scipy import signal, ndimage
SR=48000
WORK=Path(os.environ.get('SIDEREAL_SOUND_WORK',Path(__file__).resolve().parents[2]/'output/recorded-sound'))
RAW=WORK/'raw'; USED={}
def path(i):
    for f in sorted((RAW/str(i)).glob('*')):
        if f.suffix in('.wav','.mp3','.ogg','.flac','.opus','.oga'): return f
    raise FileNotFoundError(i)
@lru_cache(24)
def load(i, ch=1):
    """Whole recording at 48 kHz, kept decoded on disk and mapped, so long files cost no memory."""
    f = WORK / 'pcm' / f'{i}.{ch}.npy'
    if not f.exists():
        f.parent.mkdir(exist_ok=True)
        b = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path(i)), '-ac', str(ch), '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout
        x = np.frombuffer(b, np.float32)
        if len(x) < SR // 20:
            raise ValueError(f'{i} did not decode')
        t = f.with_suffix(f'.{os.getpid()}.tmp.npy')
        np.save(t, x.reshape(-1, ch) if ch > 1 else x)
        t.rename(f)
    return np.load(f, mmap_mode='r')
def db(v): return 10**(v/20)
def cut(i,t0,dur,fi=.002,fo=.02,ch=1):
    """Take a piece of a recording, starting at t0 seconds."""
    USED.setdefault(str(i),[]).append((round(t0,3),round(dur,3)))
    x=load(str(i),ch); a=int(t0*SR); y=x[max(0,a):a+int(dur*SR)].copy()
    return fade(y,fi,fo)
def fade(y,fi=.002,fo=.02):
    y=y.copy(); a=min(len(y)//2,int(fi*SR)); b=min(len(y)//2,int(fo*SR))
    sh=(slice(None),)+(None,)*(y.ndim-1)
    if a: y[:a]*=(np.sin(np.linspace(0,np.pi/2,a))**2)[sh]
    if b: y[-b:]*=(np.cos(np.linspace(0,np.pi/2,b))**2)[sh]
    return y
def norm(x,peak=1.): return x*peak/max(1e-9,np.abs(x).max())
def rms(x): return float(np.sqrt(np.mean(x*x)+1e-20))
def nrms(x,level): return x*db(level)/rms(x)
def hp(x,f,o=2): return signal.sosfilt(signal.butter(o,f,'high',fs=SR,output='sos'),x,axis=0)
def lp(x,f,o=2): return signal.sosfilt(signal.butter(o,f,'low',fs=SR,output='sos'),x,axis=0)
def bp(x,a,b,o=2): return signal.sosfilt(signal.butter(o,(a,b),'band',fs=SR,output='sos'),x,axis=0)
def bell(x,f,g,q=1.):
    A=10**(g/40);w=2*np.pi*f/SR;al=np.sin(w)/2/q;c=np.cos(w)
    return signal.lfilter([1+al*A,-2*c,1-al*A],[1+al/A,-2*c,1-al/A],x,axis=0)
def shelf(x,f,g,high=False):
    A=10**(g/40);w=2*np.pi*f/SR;c=np.cos(w);al=np.sin(w)/2*np.sqrt(2);s=2*np.sqrt(A)*al;k=-1 if high else 1
    b=[A*((A+1)-k*(A-1)*c+s),k*2*A*((A-1)-k*(A+1)*c),A*((A+1)-k*(A-1)*c-s)]
    a=[(A+1)+k*(A-1)*c+s,-k*2*((A-1)+k*(A+1)*c),(A+1)+k*(A-1)*c-s]
    return signal.lfilter(b,a,x,axis=0)
def speed(x,r):
    """Varispeed: r<1 is lower and longer, like slowing tape."""
    n=int(len(x)/r); t=np.arange(n)*r
    if r>1: x=lp(x,.45*SR/r,6)
    if x.ndim==2: return np.stack([ndimage.map_coordinates(x[:,k],[t],order=3,mode='constant') for k in range(x.shape[1])],1)
    return ndimage.map_coordinates(x,[t],order=3,mode='constant')
def stft(x,n=2048,h=512): return signal.stft(x,SR,nperseg=n,noverlap=n-h,axis=0)[2]
def istft(X,L,n=2048,h=512):
    y=signal.istft(X,SR,nperseg=n,noverlap=n-h)[1]; return np.pad(y,(0,max(0,L-len(y))))[:L]
def deband(x,limit=3.,above=200,n=2048,after=0.,strength=1.):
    """Damp ringing: hold every bin to `limit` times the local median across frequency."""
    if x.ndim==2: return np.stack([deband(x[:,k],limit,above,n,after,strength) for k in range(x.shape[1])],1)
    L=len(x); X=stft(x,n,n//4); M=np.abs(X); med=ndimage.median_filter(M,(31 if n>=2048 else 17,1))+1e-12
    g=np.minimum(1,limit*med/(M+1e-12))**strength; f=np.fft.rfftfreq(n,1/SR); g[f<above]=1
    if after: g[:,:int(after*SR/(n//4))]=1
    return istft(X*g,L,n,n//4)
def denoise(x,noise,amount=1.5,floor=.12,n=2048):
    """Spectral gate against a profile taken from a quiet stretch of the same recording."""
    N=np.sqrt(np.mean(np.abs(stft(noise,n,n//4))**2,axis=1))[:,None]
    X=stft(x,n,n//4); M=np.abs(X); g=np.clip(1-(amount*N/(M+1e-12))**2,0,1)**.5
    g=ndimage.uniform_filter(g,(3,3)); return istft(X*np.maximum(g,floor),len(x),n,n//4)
def damp(x,t60s,at=0.,edges=(200,800,3000)):
    """Shorter decay per band (seconds to -60 dB) counted from `at`: grease, bolts and padding."""
    parts=[];r=x
    lo=[signal.sosfiltfilt(signal.butter(2,e,'low',fs=SR,output='sos'),x,axis=0) for e in edges]
    parts=[lo[0]]+[lo[k]-lo[k-1] for k in range(1,len(edges))]+[x-lo[-1]]
    t=np.clip(np.arange(len(x))/SR-at,0,None)
    sh=(slice(None),)+(None,)*(x.ndim-1); return sum(p*(10**(-3*t/T))[sh] for p,T in zip(parts,t60s))
def env(x,ms=5.):
    y=x if x.ndim==1 else np.sqrt((x**2).mean(1))
    return np.sqrt(np.maximum(ndimage.uniform_filter1d(y*y,max(1,int(ms*SR/1000))),1e-20))
def comp(x,thr=-18,ratio=3.,att=5.,rel=80.):
    e=20*np.log10(env(x,2.)+1e-9); over=np.maximum(0,e-thr)*(1-1/ratio)
    d=over[::48]; g=np.empty_like(d); s=0.; ka=np.exp(-1/att); kr=np.exp(-1/rel)
    for k,v in enumerate(d): c=ka if v>s else kr; s=c*s+(1-c)*v; g[k]=s
    g=db(-np.interp(np.arange(len(x)),np.arange(len(d))*48,g)); return x*(g if x.ndim==1 else g[:,None])
def sat(x,drive=1.5,bias=0.):
    """Oversampled soft saturation."""
    u=signal.resample_poly(x,4,1,axis=0); u=np.tanh(drive*u+bias)-np.tanh(bias)
    return signal.resample_poly(u,1,4,axis=0)[:len(x)]/np.tanh(drive)
def limit(x,ceil=.89):
    a=np.abs(x) if x.ndim==1 else np.abs(x).max(1)
    n=int(.0025*SR); p=ndimage.maximum_filter1d(a,2*n+1); g=np.minimum(1,ceil/np.maximum(p,1e-9))
    g=ndimage.uniform_filter1d(ndimage.minimum_filter1d(g,int(.004*SR)),int(.004*SR)); y=x*(g if x.ndim==1 else g[:,None])
    return np.clip(y,-ceil,ceil)
class Mix:
    def __init__(s,dur): s.d=np.zeros((int(dur*SR),2)); s.sends={}
    def add(s,x,t=0.,g=0.,pan=0.,send=None,sg=-10.):
        """Place a layer at t seconds with gain in dB; optionally feed a room."""
        a=int(t*SR); x=x if x.ndim==2 else np.stack([x*np.cos((pan+1)*np.pi/4),x*np.sin((pan+1)*np.pi/4)],1)*1.0
        if a<0: x=x[-a:];a=0
        n=min(len(x),len(s.d)-a)
        if n<=0: return s
        s.d[a:a+n]+=x[:n]*db(g)
        if send:
            b=s.sends.setdefault(send,np.zeros_like(s.d)); b[a:a+n]+=x[:n]*db(g+sg)
        return s
    def out(s,rooms):
        y=s.d.copy(); n=min(len(y)//3,int(.45*SR))
        for k,b in s.sends.items():
            h=rooms(k); m=b.mean(1)
            y+=np.stack([signal.oaconvolve(m,h[:,c])[:len(y)] for c in(0,1)],1)
        return fade(y,0,n/SR)

# Placement, measured rooms, finishing chain.
def hit(i,t,dur,ch=1,pre=.003,fo=.05,win=.07):
    """Take one event from a recording, started just before its attack, peak set to 1."""
    x=load(str(i),ch); a=max(0,int((t-win)*SR)); m=np.asarray(x[a:int((t+win+.03)*SR)],float); m=m if ch==1 else np.abs(m).max(1); e=env(m,1.)
    k=a+int(np.argmax(e>.22*e.max())); return norm(cut(i,k/SR-pre,dur,fi=.0015,fo=min(fo,dur/2),ch=ch))
def loop(i,t0,src,dur,seed=0,xf=.35,ch=2):
    """Long bed from a steady stretch: overlapping pieces from changing start points, equal power."""
    r=np.random.default_rng(seed); x=load(str(i),ch); USED.setdefault(str(i),[]).append((t0,src)); L=int(dur*SR); X=int(xf*SR)
    y=np.zeros((L+int(src*SR)+3*X,)+x.shape[1:]); p=0; w=np.sin(np.linspace(0,np.pi/2,X)); sh=(slice(None),)+(None,)*(x.ndim-1)
    while p<L:
        n=int(min(src,r.uniform(.6,1.)*src)*SR); n=max(n,3*X); a=int(t0*SR+r.uniform(0,max(0,src*SR-n))); q=x[a:a+n].copy(); q[:X]*=w[sh]; q[-X:]*=w[::-1][sh]
        y[p:p+len(q)]+=q; p+=len(q)-X
    return nrms(y[:L],-20)
def vari(x,r):
    """Varispeed following the curve r(t) given per output sample."""
    pos=np.cumsum(r); pos%=len(x)-SR//10
    return np.stack([np.interp(pos,np.arange(len(x)),x[:,k]) for k in range(x.shape[1])],1) if x.ndim==2 else np.interp(pos,np.arange(len(x)),x)
def curve(pts,dur):
    t=np.arange(int(dur*SR))/SR; a=np.array(pts,float); return np.interp(t,a[:,0],a[:,1])
def smooth(c,ms): return ndimage.uniform_filter1d(ndimage.uniform_filter1d(c,int(ms*48),mode='nearest'),int(ms*48),mode='nearest')
def auto(x,dbc): return x*(db(dbc) if x.ndim==1 else db(dbc)[:,None])
def openlp(x,u,cuts=(300,700,1600,3600,8000)):
    """Low-pass whose opening follows u in 0..1, by crossfading fixed filters (no sweeping resonance)."""
    V=[lp(x,c) for c in cuts]; p=np.clip(u,0,1)*(len(cuts)-1); y=np.zeros_like(x)
    for k,v in enumerate(V): g=np.clip(1-np.abs(p-k),0,1); y+=v*(g if x.ndim==1 else g[:,None])
    return y
def decay(x,t60,at=0.): t=np.clip(np.arange(len(x))/SR-at,0,None); g=10**(-3*t/t60); return x*(g if x.ndim==1 else g[:,None])
def st(x): return x if x.ndim==2 else np.stack([x,x],1)
def width(x,w): m=x.mean(1,keepdims=True); return m+(x-m)*w
ROOMS=dict(corridor=['732132'],cabin=['732030'],hold=['732138'],hangar=['220752'])
def room(k):
    for i in ROOMS[k]: USED.setdefault(i,[]).append(k)
    return _room(k)
@lru_cache(None)
def _room(k):
    """Measured rooms (CC0 impulse recordings) with their ring damped; direct sound removed; unit energy."""
    def ir(i,t,d,ch=2): 
        x=np.asarray(load(str(i),2),float); e=env(np.abs(x).max(1)[int(t*SR):int((t+.3)*SR)],.5); a=int(t*SR)+int(np.argmax(e>.4*e.max())); USED.setdefault(str(i),[]).append((t,d)); return x[a+int(.0025*SR):a+int(d*SR)].copy()
    if k=='corridor': h=damp(ir(732132,0,.75),(.42,.55,.5,.34)); h=bell(hp(h,110),145,-7,1.5)
    elif k=='cabin':
        a=ir(732030,.05,.42);b=ir(732030,1.45,.42);n=min(len(a),len(b)); h=np.stack([a[:n,0],b[:n,1]],1); h=damp(hp(h,90),(.5,.42,.36,.25))
    elif k=='hold': h=lp(hp(ir(732138,0,1.35),70),6500); h=damp(h,(1.7,1.4,1.1,.7))
    elif k=='hangar': h=lp(hp(ir(220752,0,3.2),60),4200); h=damp(h,(2.9,2.3,1.7,.9))
    h=deband(h,3.,120,2048); 
    if np.corrcoef(h[:,0],h[:,1])[0,1]>.9:       # mono recording: right side uses a slightly longer copy
        h=np.stack([h[:,0],np.pad(speed(h[:,0],.971),(0,0))[:len(h)]],1)
    h=fade(h,.0005,.08); return h/np.sqrt((h**2).sum(0).mean())
def kw(x):
    y=signal.lfilter([1.53512485958697,-2.69169618940638,1.19839281085285],[1,-1.69065929318241,.73248077421585],x,axis=0)
    return signal.lfilter([1,-2,1],[1,-1.99004745483398,.99007225036621],y,axis=0)
def loud(x):
    """Loudest 400 ms, K-weighted (LUFS momentary max)."""
    p=(kw(st(x))**2).sum(1); c=np.concatenate([[0],np.cumsum(p)]); n=min(int(.4*SR),len(p)); return -.691+10*np.log10((c[n:]-c[:-n]).max()/n+1e-12)
def master(x,target,drive=1.15,thr=-16,ratio=2.):
    """Shared finish: rumble filter, gentle levelling, soft saturation, loudness, true-peak-safe limiter. Adds no filter peaks and no fixed room."""
    x=hp(st(x),28); x=x*db(-14-loud(x)); x=comp(x,thr,ratio,12,140); x=sat(x*.6,drive)/.6
    for _ in range(3): x=limit(x*db(target-loud(x)),.87)
    return x


# One plan for the whole game. Every clip passes through finish() or bed().
SENDS = dict(cabin=-13, corridor=-11, hold=-9, hangar=-8)


def tidy(x, limit=3.0):
    """Take the sting and any held note out of a contact: grease, bolts, padding."""
    return deband(x, limit, 200, 2048)


def flat(m, space=None, extra=0.0):
    """Mix to stereo, optionally adding one shared room at the house level."""
    y = m.d
    if space:
        h = room(space)
        w = y.mean(1) * db(SENDS[space] + extra)
        y = y + np.stack([signal.oaconvolve(w, h[:, c])[: len(y)] for c in (0, 1)], 1)
    return y


def carry(x, floor=-3.2):
    """Small speakers play little below 200 Hz. Trim the low end until most of the loudness survives there."""
    for _ in range(9):
        if loud(pad(st(bp(x, 200, 8000)))) - loud(pad(st(x))) > floor:
            break
        x = shelf(x, 240, -1.5)
    return x


def finish(x, target, drive=1.2, mono=False, ceil=0.82, fo=0.05):
    """Rumble filter, gentle levelling, soft saturation, loudness, peak limit. The same chain for every clip."""
    if mono and x.ndim == 2:
        x = x.mean(1)
    x = hp(x, 32)
    x = x * db(-14 - loud(pad(x)))
    x = sat(comp(x, -16, 2.0, 12, 140) * 0.6, drive) / 0.6
    for _ in range(3):
        x = limit(x * db(target - loud(pad(x))), ceil)
    return fade(x, 0.0008, min(fo, len(x) / SR / 3))


def pad(x):
    n = int(0.42 * SR)
    return x if len(x) >= n else np.concatenate([x, np.zeros((n - len(x),) + x.shape[1:])])


def seam(x, seconds=1.0):
    """Make a bed loop: its end is crossfaded, equal power, into its beginning."""
    n = int(seconds * SR)
    a = np.linspace(0, np.pi / 2, n)[(slice(None),) + (None,) * (x.ndim - 1)]
    y = x[:-n].copy()
    y[:n] = y[:n] * np.sin(a) + x[-n:] * np.cos(a)
    return y


def bed(x, target, drive=1.15, ceil=0.7):
    """Finish a loop. Filters run over a wrapped copy so that the seam stays clean."""
    y = seam(st(x))
    n = len(y)
    z = hp(np.concatenate([y[-SR:], y, y[:SR]]), 32)
    z = z * db(-14 - loud(z))
    z = sat(z * 0.6, drive) / 0.6
    for _ in range(3):
        z = limit(z * db(target - loud(z)), ceil)
    return z[SR : SR + n]
