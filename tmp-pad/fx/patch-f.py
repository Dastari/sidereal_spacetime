# For the meter only: every piece of the shared batch remembers who drew it.
import re
p='packages/render/src/ship-activation-batch.ts'; s=open(p).read()
s,n=re.subn(r'let cursor = count\+\+ \* 4 \* STRIDE;', 'const why = (globalThis as any).__why; if (why) why[count] = [new Error().stack, (globalThis as any).__hit]; let cursor = count++ * 4 * STRIDE;', s); assert n>=3,n
open(p,'w').write(s)
p='packages/render/src/ship-impacts.ts'; s=open(p).read()
s,n=re.subn(r'(const \{ look, seed, gain, y, dx, dz, struck, kind \} = hit,)', r'(globalThis as any).__hit = hit.kind; \1', s); assert n==1,n
s,n=re.subn(r'(const \{ look, dx, dz, y, seed, gain \} = hit,)', r'(globalThis as any).__hit = "shield:" + hit.kind; \1', s); assert n==1,n
open(p,'w').write(s)
p='packages/render/src/ship-activation-batch.ts'; s=open(p).read()
a='  let count = 0;\n'; assert s.count(a)==1
s=s.replace(a,'  (globalThis as any).__vertices = vertices;\n'+a); open(p,'w').write(s)
p='scripts/prefab-render-harness/effects.ts'; s=open(p).read()
a='mounts: (prefab: string) => [...layoutOf(prefab).origins.keys()]'; assert s.count(a)==1
s=s.replace(a,'mounts: (prefab: string) => [...layoutOf(prefab).origins].filter(([, o]) => /cannon|railgun|laser|beam|point-defense|plasma|flak/.test(o.component) && !/mining|tractor/.test(o.component)).map(([id]) => id)'); open(p,'w').write(s)
