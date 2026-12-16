"""Bake the provisional game-owned flightline wardrobe from the pinned 32-joint crew.

blender -b --factory-startup -P scripts/art_library/crew_flightline.py -- --out /tmp/flightline
Work in the original Blender frame (+Y forward, 32 voxels/metre). Retain the
actual rig, bind poses, garment blends and source slot ownership in the GLBs.
"""
import argparse
from collections import defaultdict
import gzip
import json
from math import cos, sin, sqrt
from pathlib import Path
import struct
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).parent))
from refit_crew_joints import Glb, ROOT, sha
from crew_flightline_parts import dress, ROUNDED
from crew_flightline_hair import comb, flowing

STUDY = ROOT / "assets/runtime/crew/study-v2-r002"
REFIT = ROOT / "assets/runtime/crew/refit-r001"
CATALOG = json.loads((ROOT / "packages/content/src/crew-study.catalog.json").read_text())
REVISION = "flightline-r004"
# Ten deterministic hemisphere directions, in the tangent frame.
RAYS = []
for i in range(10):
    z = sqrt((i+.5)/10)
    a = 2.39996323*i
    RAYS.append((cos(a)*sqrt(1-z*z), sin(a)*sqrt(1-z*z), z))


def gltf(p):
    return p.x, p.z, -p.y


def blender(p):
    return Vector((p[0], -p[2], p[1]))


class Garment:
    def __init__(self, source, name):
        self.name = name
        self.mode = source.file.stem.split("#")[-1]
        self.doc = doc = source.doc
        self.mesh, = doc["meshes"]
        self.joints = [doc["nodes"][n]["name"] for n in doc["skins"][0]["joints"]]
        self.inverse = source.rows(doc["skins"][0]["inverseBindMatrices"])
        self.materials = {m["name"][5:]:m for m in doc["materials"]}
        self.vertices = []
        self.triangles = []
        self.by_slot = defaultdict(list)
        self.hair = name.startswith(("groom.", "hair."))
        for primitive in self.mesh["primitives"]:
            slot = doc["materials"][primitive["material"]]["name"][5:]
            a = primitive["attributes"]
            rows = [source.rows(a[k]) for k in ("POSITION", "NORMAL", "COLOR_0", "JOINTS_0", "WEIGHTS_0")]
            ids = [row[0] for row in source.rows(primitive["indices"])]
            offset = len(self.vertices)
            for p, n, color, joints, weights in zip(*rows):
                at = blender(p)*32
                if name.startswith("gloves."):
                    # Taper the palm around the grip while retaining full clearance
                    # where its cuff meets the sleeve. Leave the rig and sockets fixed.
                    cuff = self.joints[joints[0]].startswith("forearm.")
                    fit = .954 if cuff else .89
                    cx = 9.5 if at.x > 0 else -9.5
                    at.x = cx + (at.x-cx)*fit
                    at.y *= fit
                    if not cuff:
                        at.z = 19 + (at.z-19)*.93
                self.vertices.append((at, blender(n), joints, weights, color))
            for i in range(0, len(ids), 3):
                self.triangle(slot, [j+offset for j in ids[i:i+3]])
        self.surface = self.tree()
        self.plates = []

    def tree(self):
        return BVHTree.FromPolygons([v[0] for v in self.vertices], self.triangles, all_triangles=True)

    def triangle(self, slot, indices):
        self.by_slot[slot].append(indices)
        self.triangles.append(indices)

    def panel(self, face, u, v, width, height, depth, slot, bone, *, bevel=.18, offset=0, shade=1, rim=0):
        """Land a chamfered patch at the actual intersection with this variant's shell."""
        outward, side = {
            "front": ((0,1,0),(1,0,0)), "rear": ((0,-1,0),(1,0,0)),
            "left": ((-1,0,0),(0,1,0)), "right": ((1,0,0),(0,1,0)),
            "top": ((0,0,1),(1,0,0)),
        }[face]
        n, x = Vector(outward), Vector(side)
        y = Vector((0,1,0) if face == "top" else (0,0,1))
        p, normal, _, _ = self.surface.ray_cast(x*u + y*v + n*80, -n, 120)
        if p is None or normal.dot(n) < .45 or (self.hair and (p.dot(n)<7 or p.z<43)):
            return
        a,b=width/2,height/2
        c=min(a*.6,b*.6,bevel)
        # Full rim on large housings. Fine piping has a rectangular footprint.
        ring= [(-a,-b),(a,-b),(a,b),(-a,b)] if c<.1 else [
            (-a+c,-b),(a-c,-b),(a,-b+c),(a,b-c),(a-c,b),(-a+c,b),(-a,b-c),(-a,-b+c)]
        if x.cross(y).dot(n)<0:
            ring.reverse()
        # A short sloped shoulder catches the key light on the larger plates.
        # Small fasteners retain just two loops. Keep the open back inside the host.
        loops = [(min(-.14, offset-.18),1)]
        if rim:
            loops.extend([(depth+offset-rim, 1), (depth+offset, 1-rim/min(a,b))])
        else:
            loops.append((depth+offset, .93 if c>.1 else 1))
        points=[p+n*z+x*(u*scale)+y*(v*scale) for z,scale in loops for u,v in ring]
        k=len(ring)
        last = k*(len(loops)-1)
        faces=[tuple(range(last,last+k))]
        for start in range(0,last,k):
            faces.extend((start+i,start+(i+1)%k,start+(i+1)%k+k,start+i+k) for i in range(k))
        self.plates.append((points,faces,slot,bone,shade))

    def build(self):
        if not self.plates:
            return
        data=bpy.data.meshes.new(self.name)
        verts, polygons, tags=[], [], []
        for points, faces, slot, bone, shade in self.plates:
            start=len(verts)
            verts.extend(points)
            polygons.extend([tuple(i+start for i in f) for f in faces])
            tags.extend([(slot,bone,shade)]*len(faces))
        data.from_pydata(verts,[],polygons)
        data.update()
        data.calc_loop_triangles()
        # Index by loop to keep crisp machined edges while sharing each face's fan.
        index={}
        for tri in data.loop_triangles:
            slot,bone,shade=tags[tri.polygon_index]
            ids=[]
            for loop in tri.loops:
                if loop not in index:
                    index[loop]=len(self.vertices)
                    p=data.vertices[data.loops[loop].vertex_index].co.copy()
                    skin = bone(self, p) if callable(bone) else ((self.joints.index(bone),0,0,0),(1,0,0,0))
                    self.vertices.append((p,tri.normal.copy(),*skin,(shade,)*3))
                ids.append(index[loop])
            self.triangle(slot,ids)
        bpy.data.meshes.remove(data)

    def bake(self):
        if flowing(self):
            comb(self)
        self.build()
        tree=self.tree()
        for i,(p,n,j,w,color) in enumerate(self.vertices):
            # Local cavities and the upper lip of each step are intentionally
            # baked into material-independent values. Colour remains editable.
            t = n.orthogonal().normalized()
            b = n.cross(t)
            start = p + n*.045
            shade=0
            for x,y,z in RAYS:
                hit=tree.ray_cast(start,t*x+b*y+n*z,3.2)[3]
                if hit is not None:
                    shade += (1-hit/3.2)**1.25
            falloff=max(.21, 1-.113*shade)
            gain=(.92+.19*n.z+.055*n.y)*falloff
            if self.hair:
                # Narrow alternating locks and a crown highlight for swept, bob,
                # cropped and tied variants. Share positions at all split normals.
                phase=p.x*1.55 + .7*sin(.38*p.z+.2*p.y)+.23*p.y
                gain*=1.01+.25*cos(phase)+.15*cos(.65*p.z+.26*p.x)
                gain*=min(1.12,max(.64,.64+.024*(p.z-39)))
            self.vertices[i]=(p,n,j,w,tuple(min(1.,max(0.,c*gain)) for c in color[:3]))

    def pack(self):
        doc=self.doc
        doc["accessors"]=[]
        doc["bufferViews"]=[]
        doc["materials"]=[]
        # Preserve byte identity for previously baked parts outside this refit.
        revision = "flightline-r003" if self.name in ROUNDED else "flightline-r002"
        doc["asset"]["generator"]="Sidereal Blender "+(REVISION if flowing(self) else revision)
        data=bytearray()
        def write(rows,kind,component,fmt,**kwargs):
            data.extend(b'\0'*(-len(data)%4))
            start=len(data)
            encode=struct.Struct("<"+fmt).pack
            for row in rows:
                data.extend(encode(*row))
            index=len(doc["accessors"])
            doc["bufferViews"].append(dict(buffer=0,byteOffset=start,byteLength=len(data)-start))
            doc["accessors"].append(dict(bufferView=index,componentType=component,type=kind,count=len(rows),**kwargs))
            return index

        doc["skins"][0]["inverseBindMatrices"]=write(self.inverse,"MAT4",5126,"16f")
        self.mesh["primitives"]=[]
        # Consolidate opaque paint slots in one skinned draw. Retain dedicated
        # glass and emissive primitives with their supplied material extensions.
        groups=defaultdict(list)
        for slot in self.by_slot:
            standalone=slot in ("visor","glass","emit","emit_b","hair")
            groups[slot if standalone else "shell"].append(slot)
        for group,slots in groups.items():
            rows,idx,spans=[],[],[]
            for slot in slots:
                ids={}
                for tri in self.by_slot[slot]:
                    for old in tri:
                        if old not in ids:
                            ids[old]=len(rows)
                            rows.append(self.vertices[old])
                        idx.append((ids[old],))
                spans.append((slot,len(ids)))
            material=self.materials.get(group)
            if group=="shell":
                material={"name":"crew.flightline","extras":{"crewPaint":spans},
                    "pbrMetallicRoughness":{"metallicFactor":.03,"roughnessFactor":.43}}
            assert material and len(rows)<65535
            pos=[gltf(v[0]/32) for v in rows]
            # Compact exact rigid weights. Keep full precision across bent joints.
            rigid = all(all(w in (0,1) for w in v[3]) for v in rows)
            weights = (write([tuple(int(w*255) for w in v[3]) for v in rows],
                             "VEC4",5121,"4B",normalized=True) if rigid
                       else write([v[3] for v in rows],"VEC4",5126,"4f"))
            # glTF byte colour vectors use four-byte alignment. The bake is
            # bounded to 0..1 and the renderer applies live linear paint later.
            colors = [tuple(round(c*255) for c in v[4])+(255,) for v in rows]
            attrs={
                "POSITION":write(pos,"VEC3",5126,"3f",min=list(map(min,zip(*pos))),max=list(map(max,zip(*pos)))),
                "NORMAL":write([gltf(v[1]) for v in rows],"VEC3",5126,"3f"),
                "JOINTS_0":write([v[2] for v in rows],"VEC4",5121,"4B"),
                "WEIGHTS_0":weights,
                "COLOR_0":write(colors,"VEC4",5121,"4B",normalized=True)}
            self.mesh["primitives"].append(dict(attributes=attrs,indices=write(idx,"SCALAR",5123,"H"),material=len(doc["materials"])))
            doc["materials"].append(material)
        data.extend(b'\0'*(-len(data)%4))
        doc["buffers"]=[dict(byteLength=len(data))]
        payload=json.dumps(doc,separators=(",",":")).encode()
        payload+=b' '*(-len(payload)%4)
        return (struct.pack("<III",0x46546C67,2,28+len(payload)+len(data))
                +struct.pack("<II",len(payload),0x4E4F534A)+payload
                +struct.pack("<II",len(data),0x004E4942)+data)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--only",nargs="*")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    files={}
    for name,part in CATALOG["parts"].items():
        if args.only and name not in args.only:
            continue
        if name.startswith(("facial.","acc.")):
            continue
        for mode,entry in part["files"].items():
            if "@" in mode:
                continue
            file=entry["file"]
            src=next(p for p in (REFIT/file,STUDY/file) if p.exists())
            source=Glb(src)
            garment=Garment(source,name)
            dress(garment)
            garment.bake()
            blob=gzip.compress(garment.pack(),compresslevel=7,mtime=0)
            target=args.out/(file.replace("@","-").replace("#","-")+".pack")
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_bytes(blob)
            files[file]={"source":sha(source.original),"sha256":sha(blob),"bytes":len(blob)}
        print(name, len(files),flush=True)
    (args.out/"manifest.json").write_text(json.dumps({"revision":REVISION,"files":files},indent=2)+"\n")

if __name__=="__main__":
    main()
