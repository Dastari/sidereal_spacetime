const T = (18 * Math.PI) / 180, W = (x, y) => [-61.489 + x * Math.cos(T) - y * Math.sin(T), -41.916 + x * Math.sin(T) + y * Math.cos(T)];
await ev(`(() => {
  const r = conn.reducers, f = r.setIntent.bind(r); let s = BigInt(Date.now()) * 1000n; r.setIntent = (a) => f({ ...a, sequence: s++ });
  window.go = async (points) => { let err = ""; const floor = meC().shipId;
    await conn.reducers.setWalkFloor({ floorId: floor }).catch((x) => (err = String(x)));
    for (const [x, y] of points) for (let i = 0; ; i++) { const m = meC(), dx = x - m.localX, dy = y - m.localY, d = Math.hypot(dx, dy); if (d < 0.4) break; if (i > 400 || m.shipId !== floor) { await conn.reducers.setIntent({ throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false }).catch(() => {}); return "STUCK " + m.localX.toFixed(1) + "," + m.localY.toFixed(1) + " to " + x.toFixed(1) + "," + y.toFixed(1) + " " + err; } const k = Math.min(1, d / 1.2) / d; await conn.reducers.setIntent({ throttle: 0, turn: 0, dx: dx * k, dy: dy * k, sprint: false }).catch((x) => (err = String(x))); await new Promise((r) => setTimeout(r, 50)); }
    await conn.reducers.setIntent({ throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false }).catch(() => {}); return "there " + err; };
})()`);
const G = (...p) => ev(`go(${JSON.stringify(p)})`), look = async (n, ms = 9000) => { await draw3d(true); await sleep(ms); await shot(n); await draw3d(false); await sleep(400); };
const where = async () => JSON.stringify(await ev("(() => { const m = meC(), v = [...conn.db.ownStationVisit.iter()][0]; return { on: m.shipId === window.ship ? 'ship' : 'station', x: +m.localX.toFixed(2), y: +m.localY.toFixed(2), z: v?.z, deck: v?.deck, own: v?.hangarId === window.ship }; })()"));
const door = JSON.parse(op("door", "fed.m.wayfarer-plan", "personnel-outer").trim()), [nx, ny] = door.normal, c = await J("claim()"), cs = Math.cos(c.toHeading), sn = Math.sin(c.toHeading), at = ([x, y]) => [c.toX + x * cs - y * sn, c.toY + x * sn + y * cs];
const step = (m) => at([door.inside[0] + nx * m, door.inside[1] + ny * m]);
await key("KeyE", 120); await sleep(3000); await see(/./);
op("sql", `UPDATE character SET local_x = ${(door.inside[0] - nx * 0.6).toFixed(3)}, local_y = ${(door.inside[1] - ny * 0.6).toFixed(3)} WHERE id = '${me}'`); await sleep(2500);
say("aboard", await where()); await look("d0-aboard");
say("out", await G([door.inside[0] + nx * 6, door.inside[1] + ny * 6]), await where()); await sleep(1500);
say("down", await G(step(8.5)), await where()); await look("d1-foot", 14000);
const back = (await ev("(() => { const m = meC(); return [m.localX, m.localY]; })()"));
// Round the ship to the lock in the east wall.
const l = ([x, y]) => { const dx = x + 61.489, dy = y + 41.916; return [dx * Math.cos(T) + dy * Math.sin(T), -dx * Math.sin(T) + dy * Math.cos(T)]; }, lo = l(back); say("foot in the wing", lo.map((v) => v.toFixed(1)).join());
const side = lo[1] < 20 ? 4 : 36;
say("to the lock", await G(W(lo[0], side), W(50, side), W(50.5, 20)), await where()); await look("d2-lock");
say("lock", await G(W(57.5, 20)), await where()); await look("d3-passage"); await see(/./);
say("before the lift", await G(W(62, 19)), await where()); await look("d4-lift");
say("behind it", await G(W(58.5, 19), W(58.5, 25.3), W(62, 25.4)), await where()); await look("d5-behind-lift");
say("in", await G(W(58.5, 25.3), W(58.5, 19), W(62, 19)), await where()); await sleep(1000); await see(/lift|./); await key("KeyE", 120); await sleep(3500);
say("in the lift", await G(W(62, 23)), await where()); await sleep(1000); await see(/lift/); await look("d6-lift-panel");
await ev(`window.F = ${JSON.stringify({ step85: step(8.5), step2: step(-2), lo, side })}`);
