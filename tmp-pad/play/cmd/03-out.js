const probe = async (n) => say("probe", n, JSON.stringify(await ev("[...window.uis].filter((u) => u.marks).map((u) => ({ now: String(u.marks.revision()).slice(0, 160), painted: String(u.marksRevision).slice(0, 160), on: u.surface?.marks?.layer.isEnabled, area: u.marksArea, n: u.markPaintCount, repaints: u.repaintCount }))")));
const ship = await J("ship"), door = JSON.parse(op("door", "fed.m.wayfarer-plan", "personnel-outer").trim());
say("door", JSON.stringify(door), JSON.stringify(await J("claim()")));
say("stand", await ev(`(async () => { const s = [...conn.db.ownConstructionPilotSeat?.iter?.() ?? []][0]; const name = Object.keys(conn.reducers).filter((k) => /leave|exit/i.test(k)); return JSON.stringify(name); })()`));
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "e", code: "KeyE", windowsVirtualKeyCode: 69 }); await sleep(120); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "e", code: "KeyE", windowsVirtualKeyCode: 69 });
await sleep(4000);
const [nx, ny] = door.normal;
op("sql", `UPDATE character SET local_x = ${(door.inside[0] - nx * 0.6).toFixed(3)}, local_y = ${(door.inside[1] - ny * 0.6).toFixed(3)} WHERE id = '${me}'`); await sleep(2500);
await draw3d(true); await sleep(6000); await probe("aboard"); await shot("c00-aboard"); await draw3d(false);
const walk = (dx, dy, ms) => ev(`(async () => { const end = performance.now() + ${ms}; let seq = BigInt(Date.now()) * 1000n, e = ""; while (performance.now() < end) { await conn.reducers.setWalkFloor({ floorId: meC().shipId }).catch((x) => (e = String(x))); await conn.reducers.setIntent({ sequence: seq++, throttle: 0, turn: 0, dx: ${dx}, dy: ${dy}, sprint: false }).catch((x) => (e = String(x))); await new Promise((r) => setTimeout(r, 60)); if (${ms} > 900 && meC().shipId !== window.ship && !window.out) { window.out = true; break; } } await conn.reducers.setIntent({ sequence: seq++, throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false }).catch(() => {}); return e; })()`);
const where = async () => JSON.stringify(await ev("(() => { const m = meC(), v = [...conn.db.ownStationVisit.iter()][0]; return { on: m.shipId === window.ship ? 'ship' : 'station', x: +m.localX.toFixed(2), y: +m.localY.toFixed(2), z: v?.z, deck: v?.deck, own: v?.hangarId === window.ship }; })()"));
say("walk", await walk(nx, ny, 6000), await where());
await draw3d(true); await sleep(9000); await probe("top"); await shot("c01-top"); await draw3d(false);
// In the station the ship's nose is east: its starboard is south.
for (let i = 2; i < 5; i++) { say("walk", await walk(0, -1, 700), await where()); await draw3d(true); await sleep(5000); await probe(i); await shot("c0" + i + "-stairs"); await draw3d(false); await sleep(1500); await probe(i + "still"); await draw3d(false); }
await ids();
