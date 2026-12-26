await ev(`(() => { window.meC = () => [...conn.db.ownCharacters.iter()][0]; window.ship = meC().shipId; window.shipNow = () => conn.db.visibleShipMotion.shipId.find(window.ship); })()`);
const m = await J("shipNow()"); op("tumbe-station", m.x + 400, m.y, m.systemId, me); await sleep(3000);
await size(1280, 720);
for (const room of ["hall", "own-hangar-P1", "hangar-lobby"]) {
  try { call("operator_place_character", me, "tumbe-test", room); } catch (e) { say("PLACE", room, String(e).slice(-300)); continue; }
  await sleep(6000); say("in", room, await ev("meC().shipId")); await draw3d(true); await sleep(9000); await shot(room + "-0-before");
  await key("KeyM", 100); await sleep(1200); await shot(room + "-1-soon"); await sleep(8000); await shot(room + "-2-later"); await ids();
  await draw3d(false); await sleep(1500); await shot(room + "-3-tool-without-3d"); await draw3d(true);
  await key("KeyM", 100); await sleep(3000); await shot(room + "-4-shut"); await draw3d(false);
}
const { writeFileSync: wf } = await import("node:fs"); wf(process.cwd() + "/tmp-pad/play/cmd/stop", "");
