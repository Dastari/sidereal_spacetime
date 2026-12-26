const { writeFileSync, readFileSync } = await import("node:fs"); const P = process.cwd() + "/tmp-pad/play";
const look = async (n, ms = 5000) => { await draw3d(true); await sleep(ms); await shot(n); await draw3d(false); await sleep(400); }, G = (p) => ev(`go(${JSON.stringify(p)})`);
// The script and the game send on one connection: one counter for both, or the server drops the game's as old.
say("one counter", await ev(`(() => { const r = conn.reducers, f = r.setIntent.bind(r); let s = BigInt(Date.now()) * 1000n; r.setIntent = (a) => f({ ...a, sequence: s++ }); return r.setIntent !== f; })()`));
const door = JSON.parse(op("door", "fed.m.wayfarer-plan", "personnel-outer").trim()), c = await J("claim()"), cs = Math.cos(c.toHeading), sn = Math.sin(c.toHeading), at = ([x, y]) => [c.toX + x * cs - y * sn, c.toY + x * sn + y * cs];
const foot = at([door.inside[0] + door.normal[0] * 8.5, door.inside[1]]), top = at([door.inside[0] - door.normal[0] * 2, door.inside[1]]); say("foot", foot, "top", top);
say("back", await G([[47, 15], [50, 15], [50, foot[1]], foot])); await look("e00-foot");
say("up", await G([top])); await sleep(1500); say("aboard", JSON.stringify(await J("(() => { const m = meC(); return [m.shipId === window.ship, m.localX, m.localY]; })()")));
const [sx, sy] = op("seat", "fed.m.wayfarer-plan").trim().split(" ").map(Number);
op("sql", `UPDATE character SET local_x = ${sx}, local_y = ${sy} WHERE id = '${me}'`); await sleep(2000);
for (let i = 0; i < 12; i++) { const r = await ev("seat()"); say("seat", r); if (r === "ok") break; await sleep(1500); }
await wait("the way out is offered", (h) => h.some((x) => x.id === "dock-leave"), 20); await ids(); await look("e01-offered", 3000); await draw3d(true); await sleep(5000); await click("dock-leave"); for (const k of [1, 2, 3, 4]) { await sleep(700); await shot("e02-refused-" + k); } await draw3d(false); say("phase", (await J("claim()"))?.phase);
writeFileSync(P + "/guest-go", "1");
for (let i = 0; i < 200 && !readFileSync(P + "/guest.log", "utf8").includes("guest outside"); i++) await sleep(500);
say("guest", readFileSync(P + "/guest.log", "utf8").slice(-300));
await click("dock-leave"); await draw3d(true);
let last = "", n = 0, at0 = Date.now(); const t0 = Date.now();
while (Date.now() - t0 < 240000) { const p = (await J("claim()"))?.phase ?? "gone"; if (p !== last) { say("PHASE", p, ((Date.now() - t0) / 1000).toFixed(1)); last = p; at0 = Date.now(); } await shot("f" + String(n++).padStart(3, "0") + "-" + p); if (p === "departing" && Date.now() - at0 > 8000) break; await sleep(200); }
await draw3d(false); await ids();
// The pilot backs out with the key of the game.
const ship0 = await J("shipNow()"); await down("KeyS");
for (let i = 0; i < 60; i++) { await sleep(1000); const m = await J("shipNow()"), c = await J("claim()"); if (i % 5 === 0 || !c) say("backs out", Math.hypot(m.x - ship0.x, m.y - ship0.y).toFixed(1), "m", Math.hypot(m.vx, m.vy).toFixed(2), "m/s", c?.phase ?? "gone"); if (!c) break; }
await up("KeyS"); say(await J("claim()") ? "NOT free" : "ok the pad is free"); await look("g00-out", 5000);
await down("Tab"); await up("Tab"); await sleep(1500); await look("g01-outside", 9000);
say("passes left", op("sql", "select * from hangar_guest").trim());
