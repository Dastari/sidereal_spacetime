# the new way: every step with the real clock, and what one call of the wound layer costs
p='packages/render/src/frame-share.ts'; s=open(p).read()
assert '    const begun = performance.now();' in s and '    if (done) return true;' in s
s=s.replace('    const begun = performance.now();','    const begun = __now();').replace('used.ms += performance.now() - begun;','const __d = __now() - begun; used.ms += __d; const __s = __of(work); __s.n++; __s.sum += __d; __s.top = Math.max(__s.top, __d); if (__d > 1.5) __s.long.push(__s.n + ":" + __d.toFixed(1));')
s=s.replace('    if (done) return true;','    if (done) { console.error("STEPS", __s.n, "sum", __s.sum.toFixed(1), "longest", __s.top.toFixed(1), __s.long.join(" ")); return true; }')
s=s.replace('/** Milliseconds of such work',"""const __now = () => Performance.prototype.now.call(performance);
const __all = new WeakMap<object, { n: number; sum: number; top: number; long: string[] }>();
const __of = (w: object) => { let s = __all.get(w); if (!s) __all.set(w, (s = { n: 0, sum: 0, top: 0, long: [] })); return s; };
/** Milliseconds of such work""",1)
open(p,'w').write('// @ts-nocheck\n'+s)
