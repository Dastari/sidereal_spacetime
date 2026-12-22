"""Bake the provisional game wardrobe packs from the pinned 32-joint crew.

blender -b --factory-startup -P scripts/art_library/crew_flightline.py -- --out /tmp/flightline
Work in the original Blender frame (+Y forward, 32 voxels/metre). Shapes come
from the study unchanged: this step only bakes cavity shading and joins opaque
paint slots into one draw. Retain the actual rig, bind poses, garment blends and
source slot ownership in the GLBs.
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

STUDY = ROOT / "assets/runtime/crew/study-v2-r003"
REFIT = ROOT / "assets/runtime/crew/refit-r002"
CATALOG = json.loads((ROOT / "packages/content/src/crew-study.catalog.json").read_text())
REVISION = "flightline-r005"
# Lights and glass keep their authored values.
UNSHADED = ("emit", "emit_b", "visor", "glass")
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
        self.doc = doc = source.doc
        self.mesh, = doc["meshes"]
        self.joints = [doc["nodes"][n]["name"] for n in doc["skins"][0]["joints"]]
        self.inverse = source.rows(doc["skins"][0]["inverseBindMatrices"])
        self.materials = {m["name"][5:]:m for m in doc["materials"]}
        self.vertices = []
        self.triangles = []
        self.by_slot = defaultdict(list)
        for primitive in self.mesh["primitives"]:
            slot = doc["materials"][primitive["material"]]["name"][5:]
            a = primitive["attributes"]
            rows = [source.rows(a[k]) for k in ("POSITION", "NORMAL", "COLOR_0", "JOINTS_0", "WEIGHTS_0")]
            ids = [row[0] for row in source.rows(primitive["indices"])]
            offset = len(self.vertices)
            for p, n, color, joints, weights in zip(*rows):
                at = blender(p)*32
                self.vertices.append((at, blender(n), joints, weights, color))
            for i in range(0, len(ids), 3):
                self.triangle(slot, [j+offset for j in ids[i:i+3]])

    def tree(self):
        return BVHTree.FromPolygons([v[0] for v in self.vertices], self.triangles, all_triangles=True)

    def triangle(self, slot, indices):
        self.by_slot[slot].append(indices)
        self.triangles.append(indices)

    def bake(self):
        tree=self.tree()
        def cavity(p,n):
            t = n.orthogonal().normalized()
            b = n.cross(t)
            start = p + n*.045
            shade=0
            for x,y,z in RAYS:
                hit=tree.ray_cast(start,t*x+b*y+n*z,3.2)[3]
                if hit is not None:
                    shade += (1-hit/3.2)**1.25
            return shade
        # The corners of a broad panel often sit under a strap or pouch. Shading
        # only those would darken the whole face, so blend in its open middle.
        middle=defaultdict(list)
        for slot,triangles in self.by_slot.items():
            if slot in UNSHADED:
                continue
            for tri in triangles:
                corners=[self.vertices[i][0] for i in tri]
                normal=self.vertices[tri[0]][1]
                area=(corners[1]-corners[0]).cross(corners[2]-corners[0]).length/2
                if area<1.5:
                    continue
                shade=sum(cavity(sum((c*(4 if k==j else 1) for j,c in enumerate(corners)),Vector())/6,normal)
                          for k in range(3))/3
                for i in tri:
                    middle[i].append((area,shade))
        plain={i for slot in UNSHADED for tri in self.by_slot.get(slot,()) for i in tri}
        for i,(p,n,j,w,color) in enumerate(self.vertices):
            if i in plain:
                continue
            shade=cavity(p,n)
            if middle[i]:
                area=sum(a for a,_ in middle[i])
                inner=sum(a*s for a,s in middle[i])/area
                share=min(.85,area/14)
                shade+=(inner-shade)*share
            # The study already paints soft variation into its colours. Add only
            # the contact shadow that the game's lights cannot give, and keep a
            # floor so recesses still show the wearer's colour.
            falloff=max(.42, 1-.075*shade)
            gain=(.93+.12*n.z+.035*n.y)*falloff
            self.vertices[i]=(p,n,j,w,tuple(min(1.,max(0.,c*gain)) for c in color[:3]))

    def pack(self):
        doc=self.doc
        doc["accessors"]=[]
        doc["bufferViews"]=[]
        doc["materials"]=[]
        doc["asset"]["generator"]="Sidereal Blender "+REVISION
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
    parser.add_argument("--share",default="0/1",help="Bake one share of the parts, e.g. 0/4; --merge joins the manifests")
    parser.add_argument("--merge",type=int,help="Join this many share manifests and stop")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    files={}
    if args.merge:
        for i in range(args.merge):
            piece=args.out/f"manifest-{i}.json"
            files.update(json.loads(piece.read_text())["files"])
            piece.unlink()
        (args.out/"manifest.json").write_text(json.dumps({"revision":REVISION,"files":dict(sorted(files.items()))},indent=2)+"\n")
        return
    share,shares=map(int,args.share.split("/"))
    for order,(name,part) in enumerate(CATALOG["parts"].items()):
        if order%shares!=share:
            continue
        if args.only and name not in args.only:
            continue
        if name.startswith(("facial.","acc.")):
            continue
        for mode,entry in part["files"].items():
            if "@" in mode and not mode.endswith("@seated"):
                continue
            file=entry["file"]
            src=next(p for p in (REFIT/file,STUDY/file) if p.exists())
            source=Glb(src)
            garment=Garment(source,name)
            garment.bake()
            blob=gzip.compress(garment.pack(),compresslevel=7,mtime=0)
            target=args.out/(file.replace("@","-").replace("#","-")+".pack")
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_bytes(blob)
            files[file]={"source":sha(source.original),"sha256":sha(blob),"bytes":len(blob)}
        print(name, len(files),flush=True)
    (args.out/(f"manifest-{share}.json" if shares>1 else "manifest.json")).write_text(json.dumps({"revision":REVISION,"files":files},indent=2)+"\n")

if __name__=="__main__":
    main()
