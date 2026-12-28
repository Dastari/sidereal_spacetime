p='scripts/prefab-render-harness/effects-film.mjs'; s=open(p).read()
a="a = __scene.onBeforeRenderObservable.add(() => (begun = real())), b = __scene.onAfterRenderObservable.add(() => times.push(real() - begun));"; assert a in s
s=s.replace(a,"""all = [], zero = performance.now(), a = __scene.onBeforeRenderObservable.add(() => (begun = real())), b = __scene.onAfterRenderObservable.add(() => { times.push(real() - begun); all.push([Math.round(real() - begun), Math.round(performance.now() - zero)]); });
        const made = engine.createEffect; engine.createEffect = function (n, ...o) { const e = made.call(this, n, ...o); if (!__seen.has(e)) { __seen.add(e); console.error("EFFECT", Math.round(performance.now() - zero), typeof n === "string" ? n : JSON.stringify(n).slice(0, 80), __who, String(o[0]?.defines ?? "").replaceAll("#define ", "").split("\\\\n").filter((d) => !__all.has(d)).slice(0, 60).join(",")); } return e; };""")
s=s.replace("(async () => {\n        const real","""(async () => {
        window.__seen ??= new Set(); window.__who = ""; window.__all = new Set("PREMULTIPLYALPHA,PBR,NUM_SAMPLES 0".split(","));
        for (const m of __scene.materials) { let P = Object.getPrototypeOf(m); while (P && !Object.hasOwn(P, "isReadyForSubMesh")) P = Object.getPrototypeOf(P); if (P && !P.__told) { P.__told = true; const old = P.isReadyForSubMesh; P.isReadyForSubMesh = function (mesh, ...r) { __who = mesh.name + "/" + this.name + "/" + mesh.parent?.name; return old.call(this, mesh, ...r); }; } }
        const real""",1)
s=s.replace("worst: Math","top: all.sort((x, y) => y[0] - x[0]).slice(0, 14).map((x) => x.join('@')).join(' '), worst: Math",1)
open(p,'w').write(s)
