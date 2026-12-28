# times of each cut and of the slowest pictures, with the real clock
import re
p='packages/render/src/prefab-ship/cut-piece.ts'; s=open(p).read()
R='const __now = () => Performance.prototype.now.call(performance);\n'
s=s.replace('export function cutPiece(','''export function cutPiece(root: TransformNode, skip: TransformNode, cut: Cut, role: MeshRole) {
  const t = __now(), r = cutPiece0(root, skip, cut, role);
  console.error("CUT", role, (__now() - t).toFixed(1), "list", __t.list.toFixed(1), "data", __t.data.toFixed(1), "clip", __t.clip.toFixed(1), "make", __t.make.toFixed(1), "meshes", __t.n, "triangles", __t.tri);
  return r;
}
const __t = { list: 0, data: 0, clip: 0, make: 0, n: 0, tri: 0 };
function cutPiece0(''',1)
s=s.replace('/** What lies inside of all planes',R+'/** What lies inside of all planes',1)
s=s.replace('  let shade = 0;\n','  let shade = 0;\n  Object.assign(__t, { list: 0, data: 0, clip: 0, make: 0, n: 0, tri: 0 }); let __a = __now();\n',1)
s=s.replace('    const positions = mesh.getVerticesData(','    __t.list += __now() - __a; __a = __now(); __t.n++;\n    const positions = mesh.getVerticesData(',1)
s=s.replace('    const place = mesh.getWorldMatrix().multiply(toShip),','    __t.data += __now() - __a; __a = __now(); __t.tri += indices.length / 3;\n    const place = mesh.getWorldMatrix().multiply(toShip),',1)
s=s.replace('    if (!shapes.length) continue;','    __t.clip += __now() - __a; __a = __now();\n    if (!shapes.length) continue;',1)
s=s.replace('  if (!found.length || shade','  __t.list += __now() - __a; __a = __now();\n  if (!found.length || shade',1)
i=s.rindex('  return node;\n}'); s=s[:i]+'  __t.make = __now() - __a;\n'+s[i:]
open(p,'w').write(s)
