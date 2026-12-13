"""Original stepped hard-surface fittings in crew rest-space voxels.

Every part keeps its own equipment identity. Panels seat on that part alone.
"""
SIDES = ((1,"right","R"),(-1,"left","L"))


def dress(g):
    p = g.panel
    name = g.name
    if g.hair:
        # Narrow parting and staggered stepped side locks outside the cap line.
        # Stay within the head joint; hanging/animated lengths retain their binds.
        if g.name.endswith(("buzz", "crop", "undercut")):
            return
        for s,face,_ in SIDES:
            if g.mode=="full":
                for i in range(3):
                    p(face, 1.3+i*1.46, 52.8+i*.86, 1.6, 5.0-i*.8, .64+i*.13,
                      "hair","head",shade=(.72,.96,.83)[i])
                for i in range(3):
                    p("front",s*(5.5+i*1.62),52.1+i*.85,1.81,3.1+i*.55,.56+i*.22,
                      "hair","head",shade=(.75,.99,.82)[i])
            # A small step at the temples under open officer caps.
            if g.mode in ("cap","full"):
                p("front",s*8.84,46.75,1.82,3.6,.45,"hair","head",shade=.85)
        return
    if name.startswith(("headwear.", "armor.helmet.")):
        helmet(g)
    if name.startswith(("armor.back.", "back.")):
        backpack(g)
    if name.startswith("armor.chest."):
        for s,_,_ in SIDES:
            p("front",s*4,31.3,3.4,2.4,.28,"graphite","chest")
            for z in (30.75,31.45,32.15):
                p("front",s*4,z,2.6,.25,.25,"steel","chest",offset=.27,bevel=0)
            p("front",s*5.5,36.6,1.2,.9,.29,"steel","chest")
            p("front",s*4.7,26.7,1.8,1.8,.28,"graphite","spine")
        p("front",0,35.3,2.5,3.1,.41,"graphite","chest")
        p("front",0,35.6,1.3,1.5,.20,"ivory","chest",offset=.39)
        p("front",0,34.4,1.4,.35,.17,"signal","chest",offset=.40,bevel=0)
        if name.endswith(("t2","t3")):
            for s,face,_ in SIDES:
                # Layered collar guards over the load-bearing outer corners.
                p("front",s*3.24,36.56,3.28,1.35,.49,"suit_secondary","chest",bevel=.37,rim=.14)
                p("front",s*3.24,36.6,1.91,.41,.12,"accent","chest",offset=.45,bevel=0)
                p("front",s*3.75,28.5,3.7,.64,.22,"dark","spine",bevel=0)
    if name == "uniform.pilot":
        pressure_layers(g)
    for s,face,side in SIDES:
        thigh,shin,toe=("thigh."+side,"shin."+side,"toe."+side)
        arm,wrist="upper_arm."+side,"forearm."+side
        if name.startswith("armor.shoulders.t"):
            p(face,0,34.5,5.1,3.6,.34,"graphite",arm,rim=.13)
            p(face,0,34.6,4.4,2.6,.19,"steel",arm,offset=.32)
            p(face,0,34.6,3.4,2.0,.15,"dark",arm,offset=.5)
            # The rank bars remain visible from the deck camera.
            tier=int(name[-1])
            for i in range(tier+1):
                y=.8*(i-tier/2)
                p(face,y,34.6,.4,1.3,.13,"signal" if s==1 else "ivory",arm,offset=.63,bevel=0)
            x=15.8 if name.endswith("t3") else 12.45
            p("front",s*x,35.2,1.1,1.1,.23,"graphite",arm)
            p("front",s*x,35.2,.6,.6,.23,"ivory",arm,offset=.20)
        if name.startswith("boots."):
            # Articulated toe caps and latch bands stop clear of the sole.
            p("front",s*3.35,1.55,4.3,.81,.31,"steel",toe)
            p("front",s*3.35,1.55,2.65,.42,.16,"graphite",toe,offset=.28,bevel=0)
            for z in (3.4,4.54):
                p("front",s*3.35,z,4.8,.67,.35,"graphite",shin)
                p("front",s*4.86,z,1.08,.75,.18,"ivory",shin,offset=.32)
            p(face,-.55,4.04,2.7,2.6,.31,"steel",shin)
            p(face,-.55,4.04,1.86,1.76,.22,"graphite",shin,offset=.3)
            p(face,-.55,4.04,.89,.89,.16,"signal",shin,offset=.48)
        if name.startswith("gloves."):
            p(face,0,21.4,3.7,2.1,.38,"graphite",wrist)
            p(face,0,21.4,2.8,1.44,.17,"steel",wrist,offset=.35)
            p(face,.4,21.4,1.38,.66,.12,"signal",wrist,offset=.51)
            p("front",s*9.5,21.4,3.1,.62,.24,"graphite",wrist)
        if name.startswith("uniform.") and name not in ("uniform.captain","uniform.scientist"):
            p("front",s*3.35,11.25,3.8,3.1,.31,"graphite",shin,rim=.13)
            p("front",s*3.35,11.25,2.95,2.25,.22,"steel",shin,offset=.27)
            p("front",s*3.35,11.38,2.31,1.4,.13,"suit_secondary",shin,offset=.46)
            p("front",s*3.35,16.25,3.65,.8,.27,"suit_secondary",thigh)
            p("front",s*4.45,16.25,1.03,.89,.22,"steel",thigh,offset=.26)
            p("front",s*9.4,30.07,2.8,.70,.19,"suit_secondary",arm)
        if name.startswith("armor.legs."):
            # Edge rail stops at the knee hinge, above the shin plate.
            p("front",s*4.35,14.44,4.06,.58,.25,"steel",thigh,bevel=0)
            p(face,0,13.68,2.58,.84,.25,"metal",thigh,bevel=0)
            p("front",s*4.4,9.9,3.08,2.25,.35,"graphite",shin)
            p("front",s*4.4,9.9,2.36,1.48,.27,"steel",shin,offset=.32)
            p("front",s*4.4,9.94,1.14,.41,.12,"signal",shin,offset=.55)
        if name == "uniform.marine":
            p("front",s*3.61,18.05,3.6,1.78,.34,"suit_secondary",thigh,rim=.12)
            p("front",s*3.61,18.49,2.66,.43,.17,"steel",thigh,offset=.31,bevel=0)
            p("front",s*3.05,17.64,1.51,.47,.18,"accent",thigh,offset=.31,bevel=0)
    if name=="uniform.captain":
        for s,_,_ in SIDES:
            for z in (23.28,24.09):
                p("front",s*9.51,z,3.28,.41,.23,"brass","forearm."+("R" if s>0 else "L"),bevel=0)
            p("front",s*4.6,28.7,1.5,.31,.15,"brass","spine",bevel=0)
    if name in ("uniform.scientist","uniform.medic"):
        for s,_,_ in SIDES:
            p("front",s*4.3,26.8,2.72,2.01,.25,"suit_primary","spine",shade=.76)
            p("front",s*4.3,27.44,2.85,.47,.23,"suit_secondary","spine",offset=.20)
    if name.startswith("uniform."):
        # Compact woven sleeve patch and a different identification tab per role.
        x=-3.25 if name.endswith((".medic",".scientist")) else 3.25
        p("front",x,33.7,3.16,1.67,.25,"graphite","chest")
        for i,c in enumerate(("ivory","signal","suit_primary")):
            p("front",x+(.87*i-.87),33.7,.62,.88,.12,c,"chest",offset=.24,bevel=0)
        if name.endswith((".security",".engineer",".scout")):
            p("front",-3.4,34.8,1.94,2.7,.40,"graphite","chest")
            p("front",-3.4,35.2,1.32,.96,.23,"signal","chest",offset=.38)
            p("front",-3.4,34.08,1.3,.32,.20,"steel","chest",offset=.38,bevel=0)


def pressure_layers(g):
    """Flight and vacuum garments share the cut. Each plate follows one limb."""
    p=g.panel
    for s,face,side in SIDES:
        arm, wrist, leg = "upper_arm."+side, "forearm."+side, "thigh."+side
        # Raised sleeve cap, coloured lock band, and a wrist coupler.
        p(face,.0,33.85,3.96,4.4,.65,"suit_secondary",arm,bevel=.62,rim=.24)
        p(face,.0,34.12,3.24,2.65,.27,"suit_primary",arm,offset=.60,bevel=.37)
        p(face,.0,33.69,2.44,.79,.16,"accent",arm,offset=.85,bevel=0)
        p("front",s*9.58,34.2,3.29,2.98,.43,"suit_secondary",arm,bevel=.49,rim=.18)
        p("front",s*9.58,34.53,2.31,.77,.21,"accent",arm,offset=.40,bevel=0)
        p("front",s*9.51,24.34,3.55,1.19,.32,"suit_secondary",wrist,bevel=.17)
        p("front",s*9.51,24.34,1.61,.56,.15,"signal" if s==1 else "accent",wrist,offset=.3,bevel=0)
        p(face,0,26.24,3.81,1.88,.29,"dark",wrist,bevel=.39)
        p(face,0,26.24,2.57,.65,.19,"steel",wrist,offset=.25,bevel=0)
        p("front",s*9.49,26.42,3.36,1.28,.23,"dark",wrist,bevel=.18)
        # Split waist so the two shells never bind across a hip joint.
        p("front",s*2.8,22,5.46,1.68,.4,"dark","pelvis",bevel=.31)
        p("front",s*4.17,22,2.09,1.8,.54,"steel","pelvis",offset=.39)
        p("front",s*4.17,22,.77,1.07,.11,"accent","pelvis",offset=.91,bevel=0)
        p("front",s*3.51,18.14,3.95,2.55,.43,"suit_secondary",leg,bevel=.4,rim=.19)
        p("front",s*3.51,18.53,2.73,.83,.21,"suit_primary",leg,offset=.41,bevel=0)
        p("front",s*3.41,14.46,4.27,.92,.22,"dark",leg,bevel=.15)
    p("front",0,22,2.94,1.94,.64,"metal","pelvis",offset=.37,rim=.17)
    p("front",0,22,1.81,.85,.14,"suit_secondary","pelvis",offset=.95,bevel=0)
    # z=32 lands behind the centre block on both body cuts. Stay on its
    # flat 33..36 face so all of the indicators sit on the same datum.
    p("front",0,34.39,4.27,3.22,.44,"dark","chest",bevel=.47,rim=.2)
    p("front",0,34.86,3.44,1.46,.19,"suit_secondary","chest",offset=.41)
    p("front",-.46,34.86,1.66,.78,.14,"signal","chest",offset=.56,bevel=0)
    p("front",.98,34.86,.62,.78,.14,"ivory","chest",offset=.56,bevel=0)
    p("front",0,33.60,2.55,.46,.17,"accent","chest",offset=.4,bevel=0)


def helmet(g):
    p=g.panel
    name=g.name
    caps=("headwear.captain_cap","headwear.police_cap","headwear.mechanic_cap")
    if name in caps:
        for s,face,_ in SIDES:
            p(face,3.8,52.1,1.7,1.7,.32,"graphite","head")
            p(face,3.8,52.1,1.1,1.1,.25,"brass","head",offset=.3)
            for y in (-4.3,-2.9,-1.5):
                p(face,y,54.5,.54,.54,.12,"dark","head")
            p("front",s*4.4,51.1,2.95,.41,.2,"brass","head",bevel=0)
        return
    if name=="headwear.nurse_cap":
        return
    sealed=name.endswith(("pilot_helmet","medic_helmet","eva_helmet","t2","t3"))
    for s,face,_ in SIDES:
        # Recessed earpiece, illuminated channel and rear heat exchanger.
        p(face,0,46.1,5.25,5.22,.43,"graphite","head",bevel=.61,rim=.18)
        p(face,0,46.1,4.48,4.35,.28,"steel","head",bevel=.57,offset=.41)
        p(face,0,46.1,3.6,3.38,.26,"dark","head",bevel=.39,offset=.66)
        for y in (-.78,.78):
            p(face,y,46.1,.72,1.89,.25,"signal","head",offset=.9)
        p(face,-4.43,52.62,4.84,3.15,.34,"graphite","head")
        for z in (51.77,52.64,53.51):
            p(face,-4.43,z,3.96,.48,.23,"steel","head",offset=.30,bevel=0)
        p(face,2.7,54.1,3.3,2.26,.29,"suit_primary","head",shade=.66)
        p(face,2.7,54.1,2.31,.55,.15,"ivory","head",offset=.27)
        p("rear",s*4.9,48.0,4.46,3.65,.29,"graphite","head")
        for z in (47,48,49):
            p("rear",s*4.9,z,3.62,.51,.2,"steel","head",offset=.28)
        if sealed:
            # A contrasting seal above the cheek and a stepped brow make
            # the faceplate legible even when the scene has no environment.
            p("front",s*6.35,52.97,3.31,1.07,.41,"dark","head",bevel=.2)
            p("front",s*6.35,53.06,2.14,.42,.18,"signal","head",offset=.38,bevel=0)
            p("front",s*6.16,42.98,3.08,1.22,.44,"suit_secondary","head",bevel=.29,rim=.12)
            p("front",s*8.4,45.3,1.5,5.4,.28,"graphite","head")
            p("front",s*8.4,46.96,.65,1.28,.21,"signal","head",offset=.25)
            p("front",s*8.4,44.37,.76,2.51,.24,"steel","head",offset=.23)
            p("front",s*4.6,41.3,3.55,1.91,.38,"dark","head")
            for x in (3.65,4.6,5.55):
                p("front",s*x,41.3,.43,1.2,.22,"steel","head",offset=.36,bevel=0)
        else:
            p("front",s*6.55,53.7,3.35,1.35,.32,"graphite","head")
            p("front",s*6.55,53.7,2.62,.62,.20,"ivory","head",offset=.28)
        if name=="headwear.eva_helmet":
            p(face,3.35,49.76,5.28,1.17,.36,"suit_secondary","head",bevel=.22)
            p(face,3.35,49.76,3.81,.61,.17,"accent","head",offset=.31,bevel=0)
            p("rear",s*2.61,54.83,2.62,1.38,.33,"suit_secondary","head")
            p("rear",s*2.61,54.83,1.67,.64,.23,"accent","head",offset=.29,bevel=0)
        if name=="armor.helmet.t3":
            # Enclose the small factory-lit brow sockets in a matched bezel.
            p("front",s*6.42,51.61,2.14,1.96,.4,"dark","head",bevel=.3)
            p("front",s*6.42,51.61,1.12,.6,.22,"signal","head",offset=.37,bevel=0)
    if name=="headwear.medic_helmet":
        for face in ("left","right"):
            p(face,3.35,53.1,1.23,4.3,.39,"accent","head")
            p(face,3.35,53.1,4.21,1.28,.47,"accent","head")
    if name=="headwear.hardhat_lamp":
        p("front",0,62.44,1.79,1.4,.34,"emit","head")
        p("front",0,59.2,2.84,.60,.23,"ivory","head")
    if sealed:
        # Stepped glints over the top of the lens. The outer facets are
        # recessed relative to the central facet on the pressure helmet.
        p("front",-4.64,50.08,2.96,.41,.11,"reflection","head",bevel=0)
        p("front",-5.45,49.31,1.4,.41,.12,"reflection","head",bevel=0)
        p("front",1.36,50.73,2.09,.32,.12,"reflection","head",bevel=0)


def backpack(g):
    p=g.panel
    if g.name.startswith("armor.back."):
        # Modular access hatch leaves the central status lamp exposed.
        p("rear",0,26.56,6.4,3.81,.46,"dark","chest",bevel=.49,rim=.19)
        for z in (25.54,26.54,27.54):
            p("rear",0,z,4.95,.48,.24,"metal","chest",offset=.42,bevel=0)
        if g.name.endswith(("t2","t3")):
            for s,_,_ in SIDES:
                p("rear",s*3.11,31.64,1.24,4.62,.62,"suit_primary","chest",rim=.18)
                p("rear",s*3.11,32.51,.65,1.64,.27,"accent","chest",offset=.58,bevel=0)
    for s,face,_ in SIDES:
        p(face,-12.31,30.65,3.46,6.1,.39,"graphite","chest")
        p(face,-12.31,30.65,2.85,4.94,.25,"steel","chest",offset=.36)
        for z in (29.35,30.65,31.95):
            p(face,-12.31,z,2.17,.72,.22,"dark","chest",offset=.58)
        for z in (27,35):
            p("rear",s*4.95,z,1.95,2.37,.27,"steel","chest")
            p("rear",s*4.95,z,1.30,1.22,.18,"graphite","chest",offset=.25)
        if g.name.startswith("armor.") or g.name=="back.engineer":
            p("rear",s*8,30.5,2.1,7.7,.45,"graphite","chest")
            p("rear",s*8,31.5,1.16,4.79,.25,"signal","chest",offset=.41)
