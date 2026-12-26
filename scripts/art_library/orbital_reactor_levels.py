"""The fusion reactor in technologies 2 to 5 (direction approved by the owner on 2026-12-26). Technology 1 is the
machine of orbital_reactor.py, as it was.

Every one has the same working parts: a core of four field coils, turning pump wheels round it, coolant with pump
and cooler, a casing, a service hatch, a display and a way out for the current. A better one does it with fewer and
better pieces on less floor:
  2  welded: eight thick tie rods, bent pipes with their own pumps, finned coolers, three cables
  3  cast: four yokes instead of rods, one manifold with a branch to each coil, one plate cooler, one large pump
  4  milled: casing and pillars from one block, plate coolers flanged to the heads, three flat rails
  5  a core that comes out: open between two pole pieces, heads that are their own coolers
Small stands upright; the others lie, with more sections of the same make between the same two heads."""
from math import cos, pi, sin, tau

from mathutils import Vector
from orbital_reactor import solids

class Machine:
    block=None  # The mesh of orbital_kit.py; `level` gets it from there.
    def __init__(s,name): s.p=Machine.block(name)
    # ---- bodies
    def box(s,slot,x,y,z,w,d,h,c=.03):
        s.p.panel(slot,x-w/2,z-h/2,w,h,y-d/2,y+d/2,c,c*.32)
    def boxb(s,slot,x,y,z,w,d,h,c=.03):   # chamfer to the back
        s.p.panel(slot,x-w/2,z-h/2,w,h,y+d/2,y-d/2,c,c*.32)
    def slab(s,slot,x,y,z,w,d,h,c=.05,lip=.014):  # chamfer on top
        s.p.panel(slot,x-w/2,y-d/2,w,d,z-h/2,z+h/2,c,lip,top=True)
    def lathe(s,slot,c,prof,sides=20,axis=2,phase=.5):
        p=s.p; prev=None
        for t,r in prof:
            ring=[]
            for i in range(sides):
                a=tau*(i+phase)/sides; v=list(c); v[axis]+=t
                v[(axis+1)%3]+=r*cos(a); v[(axis+2)%3]+=r*sin(a)
                ring.append(len(p.verts)); p.verts.append(tuple(v))
            if prev is None: p.faces.append(ring[::-1]); p.slots.append(slot)
            else:
                for i in range(sides):
                    p.faces.append([prev[i-1],prev[i],ring[i],ring[i-1]]); p.slots.append(slot)
            prev=ring
        p.faces.append(prev); p.slots.append(slot)
    def cyl(s,slot,c,l,r,axis=2,sides=20,b=None):
        b=min(.014,l*.3,r*.25) if b is None else b
        s.lathe(slot,c,[(-l/2,r-b),(-l/2+b,r),(l/2-b,r),(l/2,r-b)] if b else [(-l/2,r),(l/2,r)],sides,axis)
    def rod(s,slot,c,l,r,axis=2,sides=8): s.lathe(slot,c,[(-l/2,r),(l/2,r)],sides,axis)
    def sector(s,slot,c,r0,r1,h,a0,a1,n=4,b=.012):
        """A piece of a ring: machined shells, yokes, pillars. Angles in degrees, 90 = front."""
        p=s.p; start=len(p.verts); a0,a1=a0*pi/180,a1*pi/180
        for i in range(n+1):
            a=a0+(a1-a0)*i/n
            for r,z in ((r0,-h/2),(r1-b,-h/2),(r1,-h/2+b),(r1,h/2-b),(r1-b,h/2),(r0,h/2)):
                p.verts.append((c[0]+r*cos(a),c[1]+r*sin(a),c[2]+z))
        k=6
        for i in range(n):
            for j in range(k):
                q=start+i*k; j2=(j+1)%k
                p.faces.append([q+j,q+k+j,q+k+j2,q+j2]); p.slots.append(slot)
        p.faces.append([start+j for j in range(k)]); p.slots.append(slot)
        p.faces.append([start+n*k+j for j in reversed(range(k))]); p.slots.append(slot)
    def pipe(s,slot,pts,r,sides=8,bend=.07,seg=3):
        """A bent pipe with round elbows."""
        pts=[Vector(q) for q in pts]; path=[pts[0]]
        for a,b,c in zip(pts,pts[1:],pts[2:]):
            u=(b-a).normalized(); v=(c-b).normalized()
            k=min(bend,(b-a).length*.48,(c-b).length*.48)
            s0,s1=b-u*k,b+v*k
            for i in range(seg+1):
                t=i/seg; path.append(s0*(1-t)**2+b*2*t*(1-t)+s1*t*t)
        path.append(pts[-1])
        p=s.p; prev=None; t0=(path[1]-path[0]).normalized()
        n=t0.orthogonal().normalized()
        for i,q in enumerate(path):
            t=((path[min(i+1,len(path)-1)]-path[max(i-1,0)])).normalized()
            n=(n-t*n.dot(t)).normalized(); m=t.cross(n)
            ring=[]
            for j in range(sides):
                a=tau*(j+.5)/sides; ring.append(len(p.verts)); p.verts.append(tuple(q+n*r*cos(a)+m*r*sin(a)))
            if prev is None: p.faces.append(ring[::-1]); p.slots.append(slot)
            else:
                for j in range(sides): p.faces.append([prev[j-1],prev[j],ring[j],ring[j-1]]); p.slots.append(slot)
            prev=ring
        p.faces.append(prev); p.slots.append(slot)
    # ---- parts of a machine
    def bolts(s,c,r,n,size=.02,h=.02,slot='metal',phase=0):
        for i in range(n):
            a=tau*(i+phase)/n; s.rod(slot,(c[0]+r*cos(a),c[1]+r*sin(a),c[2]),h,size,2,6)
    def flange(s,c,r,axis=2,slot='metal',t=.035): s.cyl(slot,c,t,r,axis,10,.006)
    def rotor(s,z,r,n=12,h=.1,d=.085,w=.09,cx=0,cy=0):
        """The turning collar: blades that pump coolant through the coils."""
        for i in range(n):
            a=tau*i/n; p=s.p; st=len(p.verts)
            s.box('rotor',0,0,0,w,d,h,.014)
            for k in range(st,len(p.verts)):
                x,y,t=p.verts[k]; x,y=x*cos(a+pi/2)-(y+r)*0 , y
                # blade stands on the ring, turned with it
                px,py=p.verts[k][0],p.verts[k][1]+r
                b=a-pi/2
                p.verts[k]=(cx+px*cos(b)-py*sin(b),cy+px*sin(b)+py*cos(b),z+t)
    def plates(s,x,y,z,w,d,h,n,ends='secondary',fin='metal',c=.02):
        """A plate cooler: thin plates between two end plates, held by four bolts. Plates lie flat, stacked upwards."""
        e=.035; s.slab(ends,x,y,z-h/2+e/2,w,d,e,c,.006); s.slab(ends,x,y,z+h/2-e/2,w,d,e,c,.01)
        gap=(h-2*e)/n
        for i in range(n): s.slab(fin,x,y,z-h/2+e+gap*(i+.5),w-.03,d-.03,gap*.52,c*.7,0)
        for a in (-1,1):
            for b in (-1,1): s.rod('metal',(x+a*(w/2-.022),y+b*(d/2-.022),z),h+.03,.013,2,6)
    def pump(s,x,y,z,r=.085,l=.2,axis=2,body='orange'):
        """Wheel case below, motor with ribs on top, cable gland."""
        o=[0,0,0]; o[axis]=1
        at=lambda t:(x+o[0]*t,y+o[1]*t,z+o[2]*t)
        s.cyl('metal',at(0),.075,r*1.25,axis,12)
        s.cyl(body,at(.04+l/2),l,r,axis,12)
        for k in range(3): s.cyl('trim',at(.04+l*(.25+.25*k)),.018,r*1.1,axis,12,0)
        s.cyl('metal',at(.04+l+.012),.03,r*.62,axis,10)
    def hatch(s,x,y,z,w,h,locks=4,slot='primary',handle=True):
        """Service hatch to the front: frame, lid, hinges, handle, quarter-turn locks."""
        s.box('trim',x,y,z,w+.05,.02,h+.05,.03); s.box(slot,x,y+.018,z,w,.026,h,.025)
        for i in range(locks):
            a=(-1 if i%2 else 1); b=(-1 if i<2 else 1)
            s.rod('metal',(x+a*(w/2-.035),y+.036,z+b*(h/2-.035)),.016,.016,1,6)
        if handle:
            for a in (-1,1): s.box('metal',x+a*w*.2,y+.045,z,.022,.045,.022,0)
            s.box('metal',x,y+.068,z,w*.4+.022,.02,.026,.004)
    def console(s,x,y,z,w,h,d=.16,level=1,slot='primary'):
        """Diagnostics: display with the four phases, warning line, type plate with five squares."""
        s.box(slot,x,y-d/2,z,w,d,h,.035); s.box('trim',x,y+.004,z+.03,w-.07,.03,h-.13,.018)
        k=(w-.13)/6
        for i in range(6): s.box('trace.%d'%(i%4),x-(w-.13)/2+k*(i+.5),y+.024,z+.012,k*.55,.014,(.3+(i*7%5)*.13)*(h-.2),0)
        s.box('alarm',x,y+.024,z+h/2-.06,w-.16,.014,.014,0)
        for i in range(5): s.box('metal' if i<level else 'trim',x-.052+.026*i,y+.003,z-h/2+.032,.017,.012,.017,0)
    def window(s,z,r,claws,n=20):
        """Sight glass on the core, in the head: you see from above whether it burns."""
        s.cyl('metal',(0,0,z),.05,r+.045,2,n); s.cyl('trim',(0,0,z+.012),.05,r+.012,2,n,0); s.cyl('core.1',(0,0,z+.022),.05,r,2,n,.01)
        for i in range(claws):
            a=tau*(i+.5)/claws; s.sector('metal',(0,0,z+.03),r-.02,r+.085,.045,a*180/pi-9,a*180/pi+9,1,.006)
    def fins(s,z,r0,r1,h,n,slot='metal',t=.012):
        """Standing fins round a head, turned from the same piece."""
        for i in range(n):
            a=tau*(i+.5)/n; k=t/2; p=s.p; st=len(p.verts)
            for rr in (r0,r1):
                for q,zz in ((-k,-h/2),(k,-h/2),(k,h/2),(-k,h/2)):
                    zz2=zz-(h*.25 if rr==r1 and zz>0 else 0)
                    p.verts.append((rr*cos(a)-q*sin(a),rr*sin(a)+q*cos(a),z+zz2))
            f=[st+i for i in range(8)]
            p.faces+= [[f[3],f[2],f[1],f[0]],[f[4],f[5],f[6],f[7]]]+[[f[j],f[(j+1)%4],f[4+(j+1)%4],f[4+j]] for j in range(4)]
            p.slots+=[slot]*6
    def valve(s,x,y,z,r=.035):
        s.rod('metal',(x,y,z+.025),.05,r*.6,2,8); s.cyl('orange',(x,y,z+.06),.03,r,2,8,.006)
    def foot(s,w,d,c=.07):
        s.slab('trim',0,0,.05,w,d,.1,c,.02); s.slab('secondary',0,0,.14,w-.1,d-.1,.08,c*.8,.012)
        for a in (-1,1):
            for b in (-1,1): s.rod('metal',(a*(w/2-.055),b*(d/2-.055),.108),.03,.028,2,6)
    def coils(s,z,n,h,r,gap,inner):
        """The four phases of the field round the core, each with its ring of ions."""
        for i in range(n):
            t=z+(i-(n-1)/2)*(h+gap)
            s.cyl('core.%d'%i,(0,0,t),h,r,2,20,.016); s.cyl('ion',(0,0,t),h*.16,r+.006,2,20,0)

def two():
    m=Machine('reactor.t2.sm'); w,d=1.6,1.36; m.foot(w,d); c=1.0
    m.cyl('blue',(0,0,c),1.34,.40,2,20); m.coils(c,4,.17,.445,.006,.4)
    for s in (-1,1):
        z=lambda t:c+s*t
        m.cyl('metal',(0,0,z(.405)),.07,.52,2,20)                    # lower lip of the wheel
        m.cyl('trim',(0,0,z(.485)),.09,.53,2,20,0); m.rotor(z(.485),.545,12,.085,.09,.1)
        m.cyl('metal',(0,0,z(.555)),.05,.575,2,20)
        m.cyl('primary',(0,0,z(.65)),.14,.53,2,20,.035)               # head, turned from one piece
        m.bolts((0,0,z(.728)),.44,8,.028,.03,phase=.5)
    for i in range(8):                                               # eight thick tie rods for twelve thin
        a=tau*(i+.5)/8; q=(.49*cos(a),.49*sin(a))
        m.rod('metal',(*q,c),.78,.03,2,8)
    # power terminals on the head: three posts with insulators, bars down the back
    m.cyl('alarm',(0,0,1.445-.012),.022,.532,2,20,0)
    m.window(1.735,.19,4)
    for i in (-1,0,1):
        x=i*.13; m.cyl('trim',(x,-.34,1.77),.09,.045,2,10,.008); m.cyl('metal',(x,-.34,1.83),.03,.03,2,8,0)
        m.pipe('orange',[(x,-.34,1.84),(x,-.60,1.84),(x,-.60,.50)],.024,6)
    for t in (.75,1.15,1.55): m.boxb('trim',0,-.60,t,.36,.08,.06,.012)
    m.slab('secondary',0,-.58,.35,.42,.18,.34,.03); m.boxb('primary',0,-.665,.36,.34,.025,.24,.03)
    # coolant: two welded circuits with a pump each; flanges only where a part comes off
    for s in (-1,1):
        x=s*.67
        m.pipe('orange',[(s*.44,.12,1.62),(x,.12,1.62),(x,.12,.62)],.052); m.flange((s*.545,.12,1.62),.078,0); m.flange((x,.12,1.30),.078)
        m.pump(x,.12,.36,.075,.17); m.pipe('blue',[(x,.12,.36),(x-s*.0,-.0,.36),(s*.45,-.0,.36)],.045)
        # finned cooler column
        m.box('secondary',x,-.30,.93,.14,.30,1.42,.03)
        for k in range(11): m.slab('metal',x,-.30,.36+k*.115,.20,.35,.03,.02,0)
        m.pipe('blue',[(x,-.2,1.63),(x,-.05,1.72),(s*.40,-.05,1.72)],.04)
    m.hatch(.33,.60,.42,.40,.34,4); m.slab('secondary',.33,.50,.42,.46,.2,.42,.03)
    m.console(-.36,.64,.62,.54,.56,.2,2)
    return m

def three():
    m=Machine('reactor.t3.sm'); w,d=1.5,1.28; m.foot(w,d); c=1.0; 
    m.cyl('blue',(0,0,c),1.3,.36,2,24); m.coils(c,4,.185,.415,.004,.36)
    for s in (-1,1):
        z=lambda t:c+s*t
        m.cyl('metal',(0,0,z(.425)),.05,.53,2,24); m.cyl('trim',(0,0,z(.49)),.085,.49,2,24,0)
        m.rotor(z(.49),.515,16,.078,.08,.075); m.cyl('primary',(0,0,z(.61)),.16,.56,2,24,.04)
        m.cyl('metal',(0,0,z(.70)),.03,.42,2,24); m.bolts((0,0,z(.70)),.49,6,.024,.03)
    m.cyl('alarm',(0,0,1.392),.022,.50,2,24,0)
    m.window(1.725,.17,4,24)
    # four cast yokes carry the coils and the pull: no tie rods
    for a in (45,135,225,315):
        m.sector('secondary',(0,0,c),.425,.535,.83,a-11,a+11,2,.02)
        for t in (-.27,-.09,.09,.27): 
            q=(.54*cos(a*pi/180),.54*sin(a*pi/180),c+t); m.rod('metal',q,.03,.022,2,6)
    # one cast manifold behind: one branch to each coil
    m.boxb('primary',0,-.52,1.0,.24,.13,1.36,.035)
    for i in range(4):
        t=c+(i-1.5)*.189; m.rod('orange',(0,-.43,t),.13,.045,1,10); m.box('metal',0,-.468,t,.13,.03,.12,.02)
    m.cyl('metal',(0,-.52,1.70),.05,.075,2,12)
    # plate cooler left, its pump right
    m.plates(-.60,-.12,1.0,.25,.50,.92,15); m.box('secondary',-.60,-.12,.36,.2,.42,.36,.03)
    m.pipe('orange',[(-.06,-.52,1.55),(-.60,-.52,1.55),(-.60,-.27,1.55),(-.60,-.27,1.46)],.05); m.flange((-.33,-.52,1.55),.074,0)
    m.pump(.60,.05,.40,.10,.24); m.box('secondary',.60,.05,.27,.2,.3,.18,.03)
    m.pipe('blue',[(.60,.05,.38),(.60,-.52,.38),(.10,-.52,.38)],.05); m.flange((.60,-.25,.38),.074,1)
    m.pipe('blue',[(-.60,-.27,.5),(-.60,-.54,.5),(-.10,-.54,.5)],.05)
    # current: two rails from the head, down the right-hand side
    for k in (0,1):
        y=-.13-k*.1; m.pipe('orange',[(.36,y,1.70),(.36,y,1.815),(.69,y,1.815),(.69,y,.34)],.03,4,.05,2)
    m.slab('trim',.36,-.18,1.725,.13,.26,.07,.03)
    for t in (1.5,1.1,.7): m.box('trim',.68,-.18,t,.09,.24,.06,.015)
    m.box('secondary',.68,-.18,.27,.12,.28,.18,.03)
    m.valve(-.60,.06,1.46)
    m.box('secondary',.0,.44,.38,1.06,.24,.40,.05); m.hatch(.28,.565,.40,.36,.30,4); m.console(-.27,.60,.44,.48,.46,.12,3)
    return m

def four():
    m=Machine('reactor.t4.sm'); w,d=1.42,1.2; m.foot(w,d); c=1.0
    m.cyl('trim',(0,0,c),1.2,.33,2,24); m.coils(c,4,.17,.385,.0,.3)
    # casing milled from one block: two heads and six pillars with cooling channels inside
    for s in (-1,1):
        z=lambda t:c+s*t
        m.lathe('primary',(0,0,c),sorted([(s*.36,.49),(s*.375,.505),(s*.455,.505),(s*.455,.46)]),24)
        m.cyl('secondary',(0,0,z(.485)),.07,.425,2,24,0); m.rotor(z(.485),.465,18,.062,.07,.08)
        m.lathe('primary',(0,0,c),sorted([(s*.515,.46),(s*.515,.525),(s*.60,.525),(s*.69,.44)]),24)
        m.cyl('metal',(0,0,z(.70)),.035,.36,2,24)
        for i in range(6): a=60*i; m.sector('trim',(0,0,z(.555)),.50,.53,.045,a-13,a+13,2,.004)   # milled pockets
    m.cyl('alarm',(0,0,1.446),.018,.47,2,24,0)
    for i in range(6):
        a=30+60*i; m.sector('primary',(0,0,c),.40,.505,.74,a-9,a+9,2,.016)
        m.sector('metal',(0,0,c),.50,.512,.56,a-3,a+3,1,.003)          # plug of the cooling channel
    # twin plate coolers flanged straight to the heads, one pump each on the cooler foot
    for s in (-1,1):
        x=s*.585
        m.plates(x,-.20,1.03,.20,.52,1.02,22,'secondary','metal')
        m.box('secondary',x,-.20,.35,.18,.46,.34,.03)
        for t in (-.565,.565):
            m.box('metal',s*.50,-.20,c+t,.20,.17,.10,.02)
            m.flange((s*.485,-.20,c+t),.085,0,'orange' if t>0 else 'blue',.03)
        m.pump(x,.20,.27,.08,.2)
        m.pipe('blue',[(x,.20,.27),(x,-.0,.27)],.05)
        m.pipe('orange',[(x,-.02,1.50),(x,-.02,1.64),(s*.40,.02,1.64)],.055,10,.09); m.flange((x,-.02,1.565),.075,2)
        m.pipe('blue',[(x,.20,.44),(x,.20,.56),(s*.42,.20,.56)],.042,8,.06); m.valve(x,-.36,1.54)
    # current: three flat rails in one clamp at the back
    for k in (-1,0,1): m.boxb('orange',k*.085,-.545,.98,.05,.03,1.42,.006); m.boxb('orange',k*.085,-.48,1.66,.05,.14,.03,.004)
    for t in (.5,1.05,1.5): m.boxb('trim',0,-.545,t,.32,.065,.075,.02)
    m.box('primary',0,.40,.37,.94,.26,.38,.05); m.hatch(.24,.535,.38,.36,.27,2); m.console(-.22,.57,.40,.44,.40,.1,4)
    m.window(1.725,.15,3,24)
    for a in (90,210,330):                                            # three lifting eyes
        q=(.30*cos(a*pi/180),.30*sin(a*pi/180)); m.cyl('orange',(*q,1.735),.04,.035,2,8,.006); m.rod('trim',(*q,1.76),.012,.018,2,8)
    return m

def five():
    m=Machine('reactor.t5.sm'); w,d=1.32,1.14; m.foot(w,d); c=1.02
    # short, narrow core between two pole pieces; the open front lets the whole core come out on its rail
    m.cyl('trim',(0,0,c),.8,.235,2,24); m.coils(c,4,.125,.285,.012,.25)
    for s in (-1,1):
        z=lambda t:c+s*t
        m.lathe('metal',(0,0,c),sorted([(s*.285,.285),(s*.30,.30),(s*.40,.43),(s*.43,.44)]),28)   # pole piece
        m.cyl('secondary',(0,0,z(.465)),.07,.40,2,28,0); m.rotor(z(.465),.44,20,.062,.066,.07)
        m.lathe('primary',(0,0,c),sorted([(s*.50,.44),(s*.50,.50),(s*.565,.50),(s*.585,.48)]),28)
    m.cyl('alarm',(0,0,1.443),.018,.442,2,28,0)
    # the upper head is its own cooler: standing fins, the sight glass and the current ring in the middle
    m.cyl('secondary',(0,0,1.62),.06,.42,2,28,0); m.fins(1.665,.27,.485,.13,36); m.cyl('primary',(0,0,1.67),.15,.285,2,28,.02)
    m.cyl('orange',(0,0,1.755),.03,.255,2,28,.006); m.window(1.765,.13,3,24)
    for a in (210,270,330):
        q=lambda r:(r*cos(a*pi/180),r*sin(a*pi/180))
        m.pipe('orange',[(*q(.2),1.755),(*q(.515),1.755),(*q(.515),1.40)],.032,4,.05,2)
    # three pillars: coolant inside, current outside
    for a in (210,270,330):
        m.sector('primary',(0,0,c),.36,.50,1.0,a-15,a+15,3,.024); m.sector('orange',(0,0,c),.495,.522,.86,a-4,a+4,1,.004)
        for t in (-.40,.40): m.sector('trim',(0,0,c),.49,.525,.06,a-8,a+8,2,.006)
    # twin coolers behind the pillars, one body with its pump
    for s in (-1,1):
        x=s*.54
        m.plates(x,-.10,.98,.17,.46,.92,26,'secondary','metal'); m.box('secondary',x,-.10,.36,.17,.46,.30,.03)
        for t in (.47,-.47): m.box('metal',s*.455,-.10,c+t*1.13,.12,.2,.07,.016)
        m.pump(x,.235,.23,.075,.17); m.rod('blue',(x,.14,.25),.12,.045,1,8)
        m.pipe('blue',[(x,.235,.42),(x,.235,.535),(s*.40,.17,.535)],.045,10,.07); m.flange((x,.235,.46),.066)
        m.pipe('orange',[(x,.07,1.40),(x,.07,1.55),(s*.40,.10,1.55)],.05,10,.08); m.flange((x,.07,1.47),.07); m.valve(x,-.26,1.44)
    # core cassette: rail, slide and two handles
    for s in (-1,1):
        m.box('metal',s*.19,.36,.62-.03,.035,.46,.035,.006); m.box('metal',s*.19,.44,.40,.05,.05,.40,.01)
    m.box('primary',0,.335,c,.17,.08,.50,.03)
    for t in (-.15,.15): m.box('metal',0,.40,c+t,.14,.022,.028,.005); [m.box('metal',q,.38,c+t,.02,.05,.02,0) for q in (-.06,.06)]
    m.box('primary',0,.39,.32,.86,.24,.28,.05); m.hatch(.22,.515,.32,.32,.2,2); m.console(-.2,.55,.36,.40,.34,.09,5)
    return m

# ---- the lying machines
# sections of the core, half length, radius of the core, height of the axis, base, and how far to the side the drums lie
LYING={'md':(1,1.27,.46,1.0,2.60,2.04,(0,)),'lg':(2,1.75,.60,1.09,3.50,1.86,(0,)),
       'xl':(3,2.27,.60,1.09,4.52,1.86,(0,)),'xxl':(5,3.70,.60,1.09,7.36,1.86,(-1.66,1.66))}

def mirror(m,first,axis):
    """The other end: the same pieces from vertex `first[0]` and face `first[1]` on, on the other side."""
    p=m.p; v0,f0=first; n=len(p.verts); fs=list(zip(p.faces[f0:],p.slots[f0:]))
    for v in p.verts[v0:n]:
        w=list(v); w[axis]=-w[axis]; p.verts.append(tuple(w))
    for f,s in fs: p.faces.append([i-v0+n for i in f][::-1]); p.slots.append(s)

def barrel(m,t,n,end,r,c):
    """Core, wheels and heads, drawn upright round the origin and then laid down: 0 degrees is down, 90 front, 180 up."""
    p=m.p; v0=len(p.verts); u=r/.445; o=(0,0,0)
    bell=(.50,.46,.42,.38)[t-2]*u*.8; gap=(.21,.18,.155,.14)[t-2]*u; s=(2*(end-bell-gap)-(n-1)*gap)/n
    joints=[-end+bell+gap/2+i*(s+gap) for i in range(n+1)]; cores=[-end+bell+gap+s/2+i*(s+gap) for i in range(n)]
    rc=r*(1,.96,.9,.72)[t-2]; blades=(12,14,16,18)[t-2]
    m.cyl('trim',o,2*(end-bell),rc*.86,2,16,0)
    for z in joints:
        rr=r*(1.2,1.17,1.1,1.06)[t-2]
        for q in (-1,1): m.cyl('metal',(0,0,z+q*gap*.42),gap*.16,rr*1.04,2,20)
        m.cyl('trim',(0,0,z),gap*.68,rr*.95,2,20,0)
        m.rotor(z,rr,blades,gap*.46,.075*u,tau*rr/blades*.46)
    for z in cores:
        m.coils(z,4,s/4*(.94 if t<4 else .97),rc,s/4*(.06 if t<4 else .03),0)
        if t==2:
            for i in range(8):
                a=tau*(i+.5)/8; m.rod('metal',(r*1.09*cos(a),r*1.09*sin(a),z),s+gap*.1,.03*u,2,8)
        if t==3:
            for a in (45,135,225,315):
                m.sector('secondary',(0,0,z),rc*.99,r*1.17,s,a-10,a+10,2,.02)
                for q in (-.3,0,.3): m.rod('metal',(r*1.18*cos(a*pi/180),r*1.18*sin(a*pi/180),z+q*s),.05,.024*u,2,6)
        if t==4:
            for i in range(6):
                a=30+60*i; m.sector('primary',(0,0,z),rc*1.0,r*1.13,s,a-9,a+9,2,.018); m.sector('metal',(0,0,z),r*1.1,r*1.145,s*.72,a-3,a+3,1,.003)
            for q in (-1,1): m.sector('primary',(0,0,z+q*(s/2-.03)),rc*.9,r*1.13,.06,0,359.9,20,.012)
        if t==5:
            for q in (-1,1): m.lathe('metal',(0,0,z),sorted([(q*s*.40,rc*1.01),(q*s*.42,rc*1.05),(q*s*.485,r*1.03),(q*s*.5,r*1.03)]),20)
            for a in (28,332,262): m.sector('primary',(0,0,z),r*.86,r*1.12,s,a-14,a+14,3,.022)
            m.sector('orange',(0,0,z),r*1.11,r*1.16,s*.86,258,266,1,.004)
            # the core comes out upwards by two handles
            m.sector('primary',(0,0,z),rc*.98,rc*1.13,s*.62,170,190,2,.012)
            for q in (-.17,.17):
                m.box('metal',-rc*1.27,0,z+q*s,.022,.15*u,.03*u,.004)
                for y in (-.06,.06): m.box('metal',-rc*1.18,y*u,z+q*s,rc*.2,.022,.022,0)
    m.cyl('alarm',(0,0,joints[-1]-gap*.58),gap*.1,r*(1.15,1.13,1.12,1.0)[t-2],2,20,0); m.cyl('alarm',(0,0,joints[0]+gap*.58),gap*.1,r*(1.15,1.13,1.12,1.0)[t-2],2,20,0)
    first=len(p.verts),len(p.faces); z0=end-bell; q=lambda f:z0+bell*f; h=.0
    prof={2:[(0,1.2),(.1,1.24),(.62,1.24),(.72,1.14),(.88,1.14),(.94,1.06)],3:[(0,1.16),(.06,1.26),(.6,1.26),(.94,.92)],
          4:[(0,1.12),(.06,1.18),(.66,1.18),(.94,.94)],5:[(0,1.06),(.04,1.1),(.2,1.1),(.24,1.06)]}[t]
    m.lathe('primary',o,[(q(a),r*b) for a,b in prof],24)
    if t==2: m.cyl('secondary',(0,0,q(.36)),bell*.22,r*1.27,2,24,.008); m.bolts((0,0,q(.95)),r*.86,8,.028*u,.03)
    if t==3: m.cyl('secondary',(0,0,q(.3)),bell*.2,r*1.285,2,24,.008); m.bolts((0,0,q(.945)),r*.74,6,.026*u,.03)
    if t==4:
        for i in range(6): m.sector('trim',(0,0,q(.38)),r*1.15,r*1.2,bell*.24,60*i-15,60*i+15,2,.004)
        m.bolts((0,0,q(.945)),r*.76,6,.024*u,.02)
    if t==5:
        m.cyl('secondary',(0,0,q(.32)),bell*.2,r*.98,2,24,0); m.cyl('primary',(0,0,q(.62)),bell*.6,r*.62,2,24,.02)
        m.fins(q(.62),r*.60,r*1.1,bell*.5,30); m.cyl('orange',(0,0,q(.93)),bell*.1,r*.56,2,24,.006)
    m.window(q(.965),r*(.42,.4,.38,.34)[t-2],(4,4,3,3)[t-2],20); mirror(m,first,2)
    for i in range(v0,len(p.verts)): x,y,z=p.verts[i]; p.verts[i]=(z,y,c-x)
    return bell,gap,s,[z for z in cores],joints

def unit(t,size):
    """One drum with everything that serves it. The front is at +Y, the coolers and the current behind."""
    n,end,r,c,w,d,_=LYING[size]; less=(1,.965,.925,.875)[t-2]; end*=less; w*=less; d*=(1,.96,.92,.86)[t-2]
    m=Machine('unit'); m.foot(w,d); u=r/.445
    bell,gap,s,cores,joints=barrel(m,t,n,end,r,c); R=r*1.25; x=end-bell*.5; f,b=d/2-.17,-(d/2-.15); up=c+R
    # saddles: one under each head, and one under every wheel between two sections
    for q in (-x,x): m.box('secondary',q,0,.18+(c-.55*R-.18)/2+.06,bell*.62,R*1.7,c-.55*R-.06,.05); m.box('trim',q,0,.24,bell*.8,R*1.95,.14,.03)
    for q in joints[1:-1]: m.box('secondary',q,0,.18+(c-.8*R-.18)/2+.05,gap*.7,R*1.2,c-.8*R-.05,.03)
    # service side: a hatch and the display on one plinth
    cx,cw=(.30 if n<2 else .42),(.56,.52,.48,.44)[t-2]*(1 if n<2 else 1.18)
    m.box('secondary',0,f-.03,.37,2*cx+cw+.12,.24,.40,.05)
    m.hatch(cx,f+.10,.38,cw*.84,.28,(4,4,2,2)[t-2]); m.console(-cx,f+.15,.62,cw,.5,.2,t)
    pr=(.085,.115,.09,.08)[t-2]
    if t==2:
        for q in (-1,1):
            X=q*x; m.pipe('orange',[(X,R*.60,c+R*.62),(X,R*.60,up+.10),(X,f,up+.10),(X,f,.62)],.058); m.flange((X,f,1.16),.085); m.flange((X,f,.70),.085)
            m.pump(X,f,.34,pr,.2); m.pipe('blue',[(X-q*.02,f,.33),(X-q*.34,f,.33),(X-q*.34,.3,.33)],.05)
            L=end-.16; C=q*(L/2+.09)                                        # a finned cooler to each head
            m.box('secondary',C,b,.72,L-.08,.13,.94,.03)
            for k in range(8): m.slab('metal',C,b,.33+k*.112,L,.23,.03,.02,0)
            m.pipe('blue',[(X,b,1.10),(X,b,1.34),(X,-R*.7,1.34)],.05)
        m.slab('trim',x,.02,up+.0,bell*.62,.2,.12,.02)                      # three cables over the head to the box behind
        for i in (-1,0,1):
            X=x+i*.095; m.cyl('trim',(X,.02,up+.09),.09,.042,2,10,.008); m.pipe('orange',[(X,.02,up+.12),(X,.02,up+.165),(X,-R-.10,up+.165),(X,-R-.10,c+.15)],.024,6,.05)
        m.box('secondary',x,-R-.06,c+.02,bell*.62,.2,.3,.03)
    if t==3:
        y=-R-.10; m.boxb('primary',0,y,c,2*(end-bell),.15,.24,.035)         # one manifold, a branch to each coil
        for z in cores:
            for i in range(4): X=z+(i-1.5)*s/4; m.rod('orange',(X,(y-r)/2,c),abs(y)-r*.8,.038*u,1,8); m.box('metal',X,y+.09,c,.10*u,.03,.11*u,.02)
        m.box('secondary',-x,b+.05,.3,bell*.9,.36,.26,.03); m.plates(-x,b+.05,.98,bell*.92,.36,1.02,15)
        m.pipe('orange',[(-(end-bell)+.05,y,c+.08),(-(end-bell)+.05,y,c+R*.86),(-x,y,c+R*.86),(-x,b+.05,1.52)],.05,8,.06); m.valve(-x+bell*.28,b+.12,1.5)
        m.pump(x,f-.02,.36,pr,.26); m.box('secondary',x,f-.02,.25,.28,.3,.14,.03)
        Z=c+.30 if n<2 else c-.29; m.pipe('orange',[(x,f-.02,.66),(x,f-.02,Z),(x,R*.6,Z)],.06); m.flange((x,f-.02,.72),.09)
        m.pipe('blue',[(x,f-.02,.33),(end-bell-.06,f-.02,.33),(end-bell-.06,b,.33),(-x,b,.33)],.055)
        for k in (0,1):                                                     # two rails
            Y=.06-k*.11; m.pipe('orange',[(x+Y,.0,up-.04),(x+Y,.0,up+.08),(x+Y,-R-.12,up+.08),(x+Y,-R-.12,.40)],.032,4,.05,2)
        m.slab('trim',x,.0,up+.01,.28,.14,.08,.03); m.box('trim',x,-R-.12,c,.28,.09,.07,.015); m.box('secondary',x,-R-.10,.32,.32,.16,.24,.03)
    if t==4:
        for q in (-1,1):                                                    # a plate cooler on each head, without a pipe between
            X=q*x; Y=-R-.17; m.plates(X,Y,c+.02,bell*.86,.28,1.10,20); m.box('secondary',X,Y,.33,bell*.8,.26,.3,.03)
            for z in (-.42,.42): m.box('metal',X,-R*.86,c+z*1.0,bell*.5,.3,.12,.02); m.flange((X,-R-.02,c+z),.09,1,'orange' if z>0 else 'blue',.03)
            m.pump(X,f,.28,pr,.21); m.pipe('blue',[(X,f,.27),(X,.1,.27)],.05)
            Z=.98 if n<2 else c-.32; m.pipe('orange',[(X,f,.50),(X,f,Z),(X,R*.6,Z)],.052,10,.09); m.flange((X,f,.60),.08); m.valve(X+q*bell*.25,Y,c+.6)
        for k in (-1,0,1): m.boxb('orange',0,-R-.05,c+k*.085,2*(end-bell)+.12,.03,.05,.006)
        for z in [*joints]: m.boxb('trim',z,-R-.05,c,.08,.07,.32,.02)
    if t==5:
        for q in (-1,1):                                                    # small coolers with the pump in one body
            X=q*(x-.02); Y=-R-.12; m.plates(X,Y,.78,bell*.80,.24,.78,20); m.box('secondary',X,Y,.29,bell*.78,.24,.24,.03)
            m.pipe('orange',[(X,Y,1.16),(X,Y,c+.32),(X,-R*.6,c+.32)],.05,10,.08); m.flange((X,Y,1.22),.075)
            m.pump(X,f,.25,pr,.18); m.pipe('blue',[(X,f,.46),(X,f,.62),(X,R*.55,.62)],.046,10,.07)
    return m,end,d,R,c

def lying(t,size):
    drums=LYING[size][-1]; m=Machine(f'reactor.t{t}.{size}'); p=m.p
    one,end,d,R,c=unit(t,size); squeeze=(1,.98,.95,.9)[t-2]
    for k,y in enumerate(drums):
        y*=squeeze; n=len(p.verts); s=-1 if y<0 else 1                       # both fronts of a pair look outward
        p.verts+=[(a,b*s+y,z) for a,b,z in one.p.verts]; p.faces+=[[i+n for i in f][::s] for f in one.p.faces]
        p.slots+=[q+f'~{k}' if k and q=='rotor' else q for q in one.p.slots]
    if size not in ('xl','xxl'): return m
    def tank(x,y,span,r=.33,z=.60):
        """Coolant in store: two saddles, two bands, a sight strip."""
        m.cyl('secondary',(x,y,z),span,r,0,16,.05)
        for e in (-1,1):
            m.cyl('blue',(x+e*span*.3,y,z),.09,r+.022,0,16,0); m.box('primary',x+e*span*.3,y,.24,.22,r*1.9,.32,.05); m.cyl('metal',(x+e*span*.5,y,z),.05,r*.55,0,12,0)
        m.box('trim',x,y,.05,span*.96,r*2.1,.1,.04)
    pair=size=='xxl'; back=-(d/2+.40); front=d/2+.42
    # behind: four tanks, two long ones, one; the best has none left
    y0=0 if pair else back
    if t==2: [tank(q*end*.49,y0,end*.86) for q in (-1,1)]
    if t==3: tank(0,y0,end*1.55,.31)
    if t==4: tank(0,y0,end*1.0,.27,.55)
    if t<5:
        for q in (-1,1):                                                    # feed from the tanks to each drum
            X=q*end*(.49 if t==2 else .3)
            for s in ((-1,1) if pair else (1,)): m.pipe('blue',[(X,y0,.6+.27),(X,y0,1.12),(X,y0+s*(.40 if pair else .30),1.12),(X,y0+s*(.40 if pair else .30),.5)],.05,8,.07)
    if t==2:
        for s in ((-1,1) if pair else (1,)):
            for q in (-1,1):
                y=s*((abs(drums[0])*squeeze)+front if pair else front); X=q*end*.76; tank(X,y,end*.40,.29,.52)
                m.pipe('blue',[(X,y,.52),(X,y-s*.62,.52)],.05); m.flange((X,y-s*.34,.52),.08,1)
    return m

def level(Block,size,technology):
    """The part, ready for orbital_kit.export()."""
    Machine.block=Block
    m=lying(technology,size) if size in LYING else {2:two,3:three,4:four,5:five}[technology]()
    part=m.p
    for body in solids(part):
        v=0
        for n in body:
            f=[Vector(part.verts[i]) for i in part.faces[n]]
            for a,b in zip(f[1:],f[2:]): v+=f[0].dot(a.cross(b))
        if v<0:
            for n in body: part.faces[n]=part.faces[n][::-1]
    return part
