"""The shield generator in technologies 2 to 5. Technology 1 is the machine of orbital_power.py, as it was.
Every one: a store for the charge below, the field above it, turned by a ring of magnets, a head that takes the field
off, a square duct to the emitters behind, and a gauge in front that fills with the shield. The front is at -Y."""
from math import cos, sin, pi, tau
from mathutils import Matrix, Vector, Euler
from orbital_machine import Machine
from orbital_reactor import solids

class Shield(Machine):
    def joint(s,first,name): s.p.slots[first:]=[q+'~'+name for q in s.p.slots[first:]]
    def turnv(s,v0,c,rx=0,rz=0):
        R=Matrix.Rotation(rz,3,'Z')@Matrix.Rotation(rx,3,'X'); c=Vector(c)
        for i in range(v0,len(s.p.verts)): s.p.verts[i]=tuple(R@(Vector(s.p.verts[i])-c)+c)
    def ball(s,slot,c,r,sides=24,n=9,a0=-90,a1=90):
        s.lathe(slot,c,[(r*sin(a),max(r*cos(a),.004)) for a in ((a0+(a1-a0)*i/n)*pi/180 for i in range(n+1))],sides)
    def can(s,x,y,z,r,h,cap='orange'):
        """One capacitor: can, lit collar, cap with its terminal."""
        s.cyl('secondary',(x,y,z+h/2),h,r,2,14,.012); s.cyl('emit_a',(x,y,z+h*.80),.022,r+.004,2,14,0)
        s.cyl(cap,(x,y,z+h+.012),.03,r*.82,2,14,.008); s.cyl('metal',(x,y,z+h+.04),.03,r*.34,2,8,0)
    def duct(s,y,top,w,d,joints=(.35,.8)):
        """The way out of the field: a square duct from the head down into the deck."""
        s.boxb('blue',0,y,(top+.12)/2,w,d,top-.12,.02)
        for t in joints: s.boxb('metal',0,y,t,w+.05,d+.04,.035,.008)
        s.boxb('trim',0,y,.19,w+.07,d+.05,.12,.02)
    def gauge(s,y,z,w,h,level,d=.09):
        """In front: a column of five lamps for the charge, and five squares for the technology."""
        s.boxf('primary',0,y,z,w,d,h,.03); s.boxf('trim',0,y-d/2-.004,z+.015,w-.05,.02,h-.09,.014)
        k=(h-.13)/5
        for i in range(5): s.boxf('emit_a',0,y-d/2-.016,z-h/2+.075+k*(i+.5),(w-.10)*(.62+.095*i),.012,k*.62,0)
        for i in range(5): s.boxf('metal' if i<level else 'trim',-.044+.022*i,y-d/2-.002,z-h/2+.026,.014,.012,.014,0)
    def boxf(s,*a): s.boxb(*a)                                              # chamfer towards -Y, the front
    def ring(s,c,r0,r1,h,n,slot='metal',slots=0,sides=24):
        """A turning ring with magnets on it."""
        s.sector(slot,c,r0,r1,h,0,359.99,sides,.008)
        for i in range(slots): a=360*(i+.5)/slots; s.sector('orange',c,r1-.012,r1+.02,h*.72,a-360/slots*.27,a+360/slots*.27,2,.004)

def two():
    m=Shield('module.shield-generator.t2.sm'); m.foot(.74,.74,.06); c=.90
    for i in range(6):                                                      # six cans, each with a cable of its own
        a=tau*i/6; x,y=.262*cos(a),.262*sin(a); m.can(x,y,.18,.078,.34)
        m.pipe('orange',[(x,y,.56),(x,y,.625),(.13*cos(a),.13*sin(a),.625)],.014,6,.03,2)
    m.cyl('metal',(0,0,.43),.5,.13,2,16); m.cyl('blue',(0,0,.655),.07,.20,2,20,.016)
    m.cyl('emit_a',(0,0,c),.46,.105,2,20,0)                                  # the field, in five windings
    for i in range(5): m.cyl('trim',(0,0,.735+.0825*i),.036,.142,2,20,.008)
    f=len(m.p.slots); m.ring((0,0,c),.222,.262,.10,8,'metal',8); 
    for i in range(4): a=90*i+45; m.sector('metal',(0,0,c),.15,.225,.03,a-6,a+6,1,.004)
    m.joint(f,'field')
    for a in (90,210,330):                                                  # the three jaws of today, shorter: they hold the head
        for slot,z,h in (('primary',.775,.15),('blue',.905,.10),('primary',1.03,.14)): m.sector(slot,(0,0,z),.283,.335,h,a-24,a+24,4,.010)
        m.sector('emit_a',(0,0,.905),.33,.339,.07,a-6,a+6,1,0.002)
        m.sector('metal',(0,0,.69),.16,.335,.035,a-20,a+20,3,.008); m.sector('metal',(0,0,1.115),.16,.335,.035,a-20,a+20,3,.008)
    m.cyl('primary',(0,0,1.205),.13,.225,2,20,.03); m.cyl('metal',(0,0,1.285),.03,.17,2,20); m.cyl('emit_a',(0,0,1.302),.02,.11,2,20,0)
    m.bolts((0,0,1.275),.20,8,.014,.02,phase=.5)
    m.duct(.315,1.13,.17,.09); m.pipe('blue',[(0,.315,1.12),(0,.315,1.215),(0,.15,1.215)],.062,8,.06)
    m.gauge(-.325,.33,.22,.34,2)
    return m

def three():
    m=Shield('module.shield-generator.t3.sm'); m.foot(.70,.70,.06); c=.90
    m.slab('primary',0,0,.215,.60,.60,.09,.10,.02)
    for a in (210,330,90): m.can(.185*cos(a*pi/180),.185*sin(a*pi/180),.24,.118,.30)
    m.sector('orange',(0,0,.578),.13,.20,.02,85,335,14,.004); m.cyl('metal',(0,0,.60),.05,.21,2,24); m.cyl('primary',(0,0,.655),.08,.25,2,24,.03)
    m.cyl('emit_a',(0,0,c),.42,.085,2,20,.02)
    for s in (-1,1): m.lathe('trim',(0,0,c),sorted([(s*.15,.088),(s*.17,.12),(s*.215,.17)]),20)
    f=len(m.p.slots)                                                        # two rings, tilted against each other
    v=len(m.p.verts); m.ring((0,0,c),.185,.222,.055,0,'metal',6); m.turnv(v,(0,0,c),.42)
    v=len(m.p.verts); m.ring((0,0,c),.142,.170,.045,0,'orange',0); m.turnv(v,(0,0,c),-.55); m.joint(f,'field')
    for s in (-1,1):                                                        # one cast yoke instead of posts
        m.box('secondary',s*.285,.02,.90,.07,.20,.56,.03); m.box('secondary',s*.23,.02,.655,.16,.22,.09,.025); m.box('secondary',s*.23,.02,1.155,.16,.22,.09,.025)
        for t in (.75,1.05): m.rod('metal',(s*.323,.02,t),.02,.022,0,6)
    m.cyl('primary',(0,0,1.195),.13,.215,2,24,.035); m.cyl('metal',(0,0,1.27),.03,.14,2,24); m.cyl('emit_a',(0,0,1.285),.02,.09,2,20,0)
    m.duct(.295,1.20,.20,.08,(.45,.95)); m.box('blue',0,.20,1.19,.18,.18,.07,.015)
    m.gauge(-.31,.36,.20,.32,3,.08)
    return m

def four():
    m=Shield('module.shield-generator.t4.sm'); m.foot(.66,.66,.06); c=.89
    m.box('primary',0,0,.385,.24,.50,.41,.03)                                # the store: two packs of plates in one block
    for s in (-1,1): m.plates(s*.205,0,.385,.17,.46,.40,14,'secondary','metal')
    for s in (-1,1): m.boxf('orange',s*.205,-.236,.385,.03,.012,.33,0)
    m.slab('primary',0,0,.615,.56,.50,.06,.10,.02)
    for s in (-1,1):                                                        # a ball in two milled shells
        m.lathe('primary',(0,0,c),sorted([(s*.088,.198),(s*.088,.236),(s*.13,.236),(s*.215,.175),(s*.255,.175)]),24)
        m.cyl('trim',(0,0,c+s*.083),.012,.225,2,24,0)
        for i in range(6): a=60*i; m.sector('trim',(0,0,c+s*.11),.225,.240,.03,a-14,a+14,2,.002)
    m.ball('emit_a',(0,0,c),.186)
    f=len(m.p.slots); m.ring((0,0,c),.215,.268,.06,0,'metal',12); m.joint(f,'field')
    for a in (30,150,270+0): 
        if a==270: continue
        m.sector('primary',(0,0,c),.275,.325,.60,a-11,a+11,2,.012); m.sector('metal',(0,0,c),.32,.33,.44,a-3,a+3,1,.002)
        for t in (-.28,.28): m.sector('primary',(0,0,c+t),.15,.30,.05,a-11,a+11,2,.008)
    m.cyl('primary',(0,0,1.175),.07,.20,2,24,.02); m.cyl('metal',(0,0,1.215),.03,.13,2,24); m.cyl('emit_a',(0,0,1.23),.02,.08,2,20,0)
    m.duct(.285,1.20,.19,.07,(.62,)); m.box('blue',0,.18,1.165,.17,.19,.05,.012)
    m.gauge(-.29,.38,.17,.32,4,.07)
    return m

def five():
    m=Shield('module.shield-generator.t5.sm'); m.foot(.62,.62,.06); c=.90
    m.cyl('secondary',(0,0,.21),.06,.27,2,28,.01); m.fins(.375,.14,.275,.27,40); m.cyl('orange',(0,0,.375),.25,.145,2,24,0)   # the store is the foot of the lower pole
    m.cyl('primary',(0,0,.535),.05,.28,2,28,.016)
    m.lathe('primary',(0,0,.56),[(0,.26),(.03,.25),(.12,.13),(.15,.115)],28); m.lathe('metal',(0,0,.71),[(0,.115),(.015,.115),(.03,.075)],28)
    m.lathe('metal',(0,0,1.06),[(0,.075),(.015,.115),(.03,.115)],28); m.lathe('primary',(0,0,1.09),[(0,.115),(.03,.13),(.10,.23),(.15,.23),(.17,.21)],28)
    m.ball('emit_a',(0,0,c),.125)                                            # held free: nothing touches it
    f=len(m.p.slots); v=len(m.p.verts); m.ring((0,0,c),.205,.235,.035,0,'metal',16,32); m.turnv(v,(0,0,c),.20); m.joint(f,'field')
    m.cyl('metal',(0,0,1.262),.012,.15,2,24,0); m.cyl('emit_a',(0,0,1.27),.014,.10,2,24,0)
    m.boxb('primary',0,.285,.72,.20,.09,1.16,.025); m.boxb('blue',0,.332,.72,.12,.012,.98,0)      # one arm: post and duct in one
    m.box('primary',0,.19,1.19,.18,.19,.11,.025); m.box('primary',0,.21,.50,.18,.14,.11,.025)
    m.gauge(-.27,.33,.15,.28,5,.06)
    return m

def level(Block,technology):
    Machine.block=Block; m={2:two,3:three,4:four,5:five}[technology](); part=m.p
    for body in solids(part):
        v=0
        for n in body:
            f=[Vector(part.verts[i]) for i in part.faces[n]]
            for a,b in zip(f[1:],f[2:]): v+=f[0].dot(a.cross(b))
        if v<0:
            for n in body: part.faces[n]=part.faces[n][::-1]
    return part
