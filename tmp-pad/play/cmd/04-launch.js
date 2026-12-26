const T = (18 * Math.PI) / 180, W = (x, y) => [-61.489 + x * Math.cos(T) - y * Math.sin(T), -41.916 + x * Math.sin(T) + y * Math.cos(T)];
const G = (...p) => ev(`go(${JSON.stringify(p)})`), look = async (n, ms = 9000) => { await draw3d(true); await sleep(ms); await shot(n); await draw3d(false); await sleep(400); }, F = await J("F");
say("to the stairs", await G(W(50, F.side), W(F.lo[0], F.side), F.step85)); await look("g0-foot");
say("up", await G(F.step2)); await sleep(1500); say("aboard", JSON.stringify(await J("(() => { const m = meC(); return [m.shipId === window.ship, m.localX, m.localY]; })()")));
const [sx, sy] = op("seat", "fed.m.wayfarer-plan").trim().split(" ").map(Number);
op("sql", `UPDATE character SET local_x = ${sx}, local_y = ${sy} WHERE id = '${me}'`); await sleep(2000);
for (let i = 0; i < 12; i++) { const r = await ev("seat()"); say("seat", r); if (r === "ok") break; await sleep(1500); }
await wait("the way out is offered", (h) => h.some((x) => x.id === "dock-leave"), 20); await ids(); await look("g1-helm"); await click("dock-leave");
await size(960, 540); await draw3d(true);
let last = "", n = 0, at0 = Date.now(); const t0 = Date.now();
while (Date.now() - t0 < 240000) { const p = (await J("claim()"))?.phase ?? "gone"; if (p !== last) { say("PHASE", p, ((Date.now() - t0) / 1000).toFixed(1)); last = p; at0 = Date.now(); } await shot("h" + String(n++).padStart(3, "0") + "-" + p); if (/departing|gone/.test(p) && Date.now() - at0 > 8000) break; await sleep(300); }
await draw3d(false);
const ship0 = await J("shipNow()"); await down("KeyS");
for (let i = 0; i < 60; i++) { await sleep(1000); const m = await J("shipNow()"), c = await J("claim()"); if (i % 5 === 0 || !c) say("backs out", Math.hypot(m.x - ship0.x, m.y - ship0.y).toFixed(1), "m", c?.phase ?? "gone"); if (!c) break; }
await up("KeyS"); say(await J("claim()") ? "NOT free" : "ok the pad is free"); await size(1280, 720); await look("i0-out");
