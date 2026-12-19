"""Blender 4.3 background build. Run from project root with blender -b -P scripts/art_library/industry/build.py."""
import math
from pathlib import Path
import bpy

out = Path.cwd() / 'assets/art-library/industry/r001'
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def paint(name, rgb, metal=.35, glow=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    node = mat.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value = (*rgb, 1)
    node.inputs['Metallic'].default_value = metal
    if glow:
        node.inputs['Emission Color'].default_value = (*rgb, 1)
        node.inputs['Emission Strength'].default_value = glow
    return mat


blue = paint('Cobalt enamel', (.025, .09, .26))
dark = paint('Graphite', (.014, .021, .044))
white = paint('Porcelain', (.73, .82, .91))
steel = paint('Machined alloy', (.28, .35, .44), .7)
gold = paint('Safety orange', (.97, .25, .018))
cyan = paint('Arc', (.025, .68, 1), .1, 3)
hot = paint('Furnace', (1, .15, .018), .1, 3)


def part(pos, size, material, sides=0, rot=(0, 0, 0)):
    if sides:
        bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=.5, depth=1, location=pos)
    else:
        bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    obj = bpy.context.object
    obj.name = material.name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler = rot
    obj.data.materials.append(material)
    mod = obj.modifiers.new('Chamfer', 'BEVEL')
    mod.width = min(size)*.09
    mod.segments = 1


def save(name):
    bpy.ops.export_scene.gltf(filepath=str(out / (name + '.glb')), export_format='GLB',
                              export_apply=True, export_animations=False)
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()


part((0, 0, 0), (.57, .58, .24), dark)
part((0, .04, .097), (.49, .52, .16), white)
part((0, 0, .183), (.11, .53, .022), gold)
part((0, -.306, 0), (.34, .10, .165), blue)
part((0, -.36, 0), (.23, .018, .066), cyan)
for side in [-1, 1]:
    for y in [-.19, .19]:
        part((side*.33, y, 0), (.22, .22, .16), blue, 8)
        part((side*.33, y, .086), (.16, .16, .025), steel, 12)
        part((side*.33, y, .102), (.11, .11, .013), dark, 12)
        part((side*.33, y, -.09), (.13, .13, .044), cyan, 12)
    part((side*.208, -.31, -.085), (.065, .26, .07), gold)
    part((side*.196, -.47, -.085), (.046, .13, .045), steel, 8, (math.pi/2, 0, 0))
    part((side*.196, -.54, -.085), (.037, .03, .037), cyan)
save('repair-drone')

for name in ['ore', 'scrap', 'crystal', 'parts', 'ingot', 'panel', 'canister']:
    if name in ('ore', 'crystal'):
        for i in range(5):
            x = i*.072 - .14
            part((x, .04*math.sin(i*2), .105), (.136, .13, .14+.14*math.sin(i*.79)),
                 [blue, cyan][i%2] if name == 'crystal' else [dark, steel, gold][i%3], 5,
                 (.15, x*3, i))
    elif name=='canister':
        part((0,0,.18),(.21,.21,.32),white,12)
        for z in [.035,.25,.315]: part((0,0,z),(.235,.235,.042),blue,12)
        part((0,0,.365),(.1,.1,.072),gold,8)
        part((0,-.108,.14),(.056,.01,.13),cyan)
    elif name=='parts':
        part((0,0,.04),(.35,.24,.08),dark)
        for x in [-.1,0,.1]:
            part((x,0,.11),(.08,.20,.09),steel)
            part((x,-.075,.16),(.045,.035,.012),gold)
            for y in [.01,.04,.07]:part((x,y,.16),(.064,.014,.016),blue)
    elif name=='panel':
        part((0,0,.025),(1,1,.05),dark)
        part((0,0,.06),(.96,.96,.036),steel)
        for x in [-.42,.42]:
            for y in [-.42,.42]:part((x,y,.08),(.054,.054,.01),dark,8)
    else:
        for i in range(4):
            part((0,0,.03+.055*i),(.32,.16,.055),[steel,blue,gold,dark][i] if name=='scrap' else steel,0,
                 (0,0,i*.48 if name=='scrap' else 0))
        if name=='ingot':
            for x in [-.095,.095]:part((x,0,.11),(.031,.17,.23),gold)
    save(name)

machines = 'extractor smelter chemical_refinery polymer_plant composite_fabricator advanced_alloy_forge biotech_vat capital_forge drydock fabricator_sm fabricator_md fabricator_lg recycler'
for i, name in enumerate(machines.split()):
    n = {'fabricator_sm':1,'fabricator_md':2,'fabricator_lg':3,'drydock':4,'capital_forge':3}.get(name,2)
    w = n*.92
    part((0,0,.11),(w,.91,.22),dark)
    part((0,.32,.65),(w,.26,1.1),blue)
    part((0,-.05,.25),(w,.74,.08),steel)
    for j in range(n):
        x = .92*j - (w-.92)/2
        part((x,.18,.78),(.79,.05,.69),dark)
        if name in ('smelter','advanced_alloy_forge','capital_forge','recycler'):
            for z,d,mat in [(.39,.58,steel),(.54,.52,hot),(.76,.61,dark),(.99,.48,gold)]:
                part((x,-.105,z),(d,d,.211),mat,10)
        elif name in ('chemical_refinery','polymer_plant','biotech_vat'):
            for k in [-1,1]:
                part((x+k*.18,-.13,.69),(.31,.31,.78),white,12)
                for z in [.37,.96]:part((x+k*.18,-.13,z),(.34,.34,.09),blue,12)
                part((x+k*.18,-.29,.67),(.05,.02,.4),cyan)
        else:
            for k in [-1,1]:
                part((x+k*.38,-.11,.72),(.082,.092,.9),steel)
                part((x+k*.38,-.11,.85),(.105,.13,.17),gold)
            part((x,-.11,.85),(.7,.09,.09),steel)
            part((x,-.11,.78),(.22,.24,.26),white)
            part((x,-.11,.62),(.085,.085,.095),cyan,8)
            part((x,-.115,.31),(.62,.49,.042),blue)
        part((x,0,1.17),(.9,.69,.115),white)
        part((x,-.351,1.17),(.42,.023,.04),hot if i in [1,5,7] else cyan)
        for k in range(i%5+1):part((x-.32+.082*k,-.46,.11),(.043,.02,.14),gold)
    save(name)
