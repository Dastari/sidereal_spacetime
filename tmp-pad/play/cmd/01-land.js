await size(960, 540);
await ev(`(() => {
  window.meC = () => [...conn.db.ownCharacters.iter()][0];
  window.shipNow = () => conn.db.visibleShipMotion.shipId.find(window.ship);
  window.claim = () => conn.db.ownStationBerth.shipId.find(window.ship);
  window.seat = async () => { const f = [...conn.db.ownAuthoredFlights.iter()].find((f) => f.shipId === meC().shipId); return conn.reducers.enterAuthoredPilot({ stationId: f.stationId, expectedStationRevision: f.stationRevision, operationId: crypto.randomUUID() }).then(() => "ok", String); };
})()`);
const ship = await J("meC().shipId"); await ev(`window.ship = ${JSON.stringify(ship)}`);
const [sx, sy] = op("seat", "fed.m.wayfarer-plan").trim().split(" ").map(Number);
op("sql", `UPDATE character SET local_x = ${sx}, local_y = ${sy} WHERE id = '${me}'`); await sleep(2000);
for (let i = 0; i < 12; i++) { const r = await ev("seat()"); say("seat", r); if (r === "ok") break; await sleep(1500); }
const m = await J("shipNow()"), O = { x: m.x + 200, y: m.y };
op("tumbe-station", O.x, O.y, m.systemId, me); await ev(`window.O = ${JSON.stringify(O)}`); await sleep(4000);
say("stations", JSON.stringify(await J("[...conn.db.visibleStations.iter()].map((g) => [g.stationId, g.planId, g.planRevision, g.x, g.y])")));
const T = (18 * Math.PI) / 180, W = (x, y) => [-61.489 + x * Math.cos(T) - y * Math.sin(T), -41.916 + x * Math.sin(T) + y * Math.cos(T)];
let [x, y] = W(-60, 20); op("move", ship, O.x + x, O.y + y, -Math.PI / 2 + T); await sleep(5000);
await size(1280, 720); await key("Tab"); await sleep(2500); await ids();
for (let i = 0; i < 8 && !(await hits()).some((h) => h.id === "dock-ask"); i++) { await key("Period"); await sleep(800); }
await see(/dock/); await draw3d(true); await sleep(15000); await shot("a0-outside"); await draw3d(false);
await click("dock-ask"); await sleep(1200); await see(/dock/); await shot("a1-list"); await click("dock-P1"); await sleep(2500);
if (!(await J("claim()"))) say("BY HAND", await ev(`conn.reducers.requestStationBerth({ stationId: "tumbe-test", berthId: "P1", operationId: crypto.randomUUID() }).then(() => "ok", String)`)); await sleep(1500);
say("claim", JSON.stringify(await J("claim()"))); await see(/dock/); await draw3d(true); await sleep(6000); await shot("a2-assigned"); await draw3d(false);
[x, y] = W(25, 20); op("move", ship, O.x + x, O.y + y, -Math.PI / 2 + T);
await size(960, 540); await draw3d(true);
let last = "", n = 0, at = 0; const t0 = Date.now();
while (Date.now() - t0 < 240000) { const p = (await J("claim()"))?.phase; if (p !== last) { say("PHASE", p, ((Date.now() - t0) / 1000).toFixed(1)); last = p; at = Date.now(); } await shot("b" + String(n++).padStart(3, "0") + "-" + p); if (p === "docked" && Date.now() - at > 9000) break; await sleep(300); }
await size(1280, 720); await sleep(6000); await shot("c0-helm-in-hangar"); await draw3d(false); await ids();
