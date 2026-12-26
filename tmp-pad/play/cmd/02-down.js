const O = await J("O");
say("ask", await ev(`conn.reducers.requestStationBerth({ stationId: "keystone-test", berthId: "P1", operationId: crypto.randomUUID() }).then(() => "ok", String)`)); await sleep(1500); say("claim", JSON.stringify(await J("claim()")));
op("move", await J("ship"), O.x + 26, O.y - 2.6, -Math.PI / 2);
await draw3d(true);
let last = "", n = 0, at = 0; const t0 = Date.now();
while (Date.now() - t0 < 240000) { const c = await J("claim()"); const p = c?.phase; if (p !== last) { say("PHASE", p, ((Date.now() - t0) / 1000).toFixed(1)); last = p; at = Date.now(); } await shot("b" + String(n++).padStart(3, "0") + "-" + p); if (p === "docked" && Date.now() - at > 9000) break; await sleep(200); }
await draw3d(false); await ids();
