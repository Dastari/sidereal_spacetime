import { KEYSTONE_PLAN } from "__REPO__/packages/content/src/station-plan";
import { STARTER_CATALOG, STARTER_PREFAB_ID } from "__REPO__/scripts/native-starter-smoke";
import { operatorCall, operatorSql } from "__REPO__/scripts/smoke-operator";
import { placeKeystone } from "__REPO__/scripts/station-smoke";
const url = process.env.PLAY_URL!, db = process.env.PLAY_DB!;
if (!url || url.includes(":3100") || !db.endsWith("-smoke")) throw Error("private only");
const [what, ...a] = process.argv.slice(2);
const call = (r: string, ...v: (string | number | boolean)[]) => operatorCall(url, db, r, ...v.map((x) => JSON.stringify(x)));
if (what === "starter") operatorCall(url, db, "operator_set_starter_prefab", JSON.stringify("s" + Date.now()), JSON.stringify(a[0] ?? STARTER_PREFAB_ID), JSON.stringify(STARTER_CATALOG.revision), "false");
else if (what === "sql") console.log(operatorSql(url, db, a[0]!));
else if (what === "call") console.log(operatorCall(url, db, a[0]!, JSON.stringify("p" + Date.now()), ...a.slice(1)));
else if (what === "keystone") placeKeystone((r: string, ...v: string[]) => operatorCall(url, db, r, ...v), { x: Number(a[0]), y: Number(a[1]) }, a[2]!, [a[3]!]);
void call;
import { prefabById } from "__REPO__/packages/content/src/prefabs";
import { prefabFlightModel } from "__REPO__/packages/sim/src/prefab-flight";
import { prefabPilotPose } from "__REPO__/packages/sim/src/construction-pilot";
if (what === "seat") console.log(prefabPilotPose(prefabFlightModel(prefabById(a[0] ?? STARTER_PREFAB_ID)!, STARTER_CATALOG).station!).approach.join(" "));
import { ACUBENS } from "__REPO__/packages/content/src/star-systems";
import { spatialCell } from "__REPO__/packages/sim/src/spatial-cells";
import { prefabCargoGrids } from "__REPO__/packages/content/src/ship-prefab";
const sql = (q: string) => operatorSql(url, db, q);
if (what === "pirate-place") { operatorCall(url, db, "operator_open_star_system", JSON.stringify("o" + Date.now()), JSON.stringify("acubens"), "true"); const g = ACUBENS.bodies.find((b) => b.name === "Gregale")!, b = { x: g.x + 60, y: g.y + 2050 }; console.log(JSON.stringify({ G: ACUBENS.gate, BASE: { x: b.x, y: b.y }, system: ACUBENS.id })); }
if (what === "put") { const [ship, id, x, y, h] = a, c = spatialCell({ x: Number(x), y: Number(y) });
  sql(`UPDATE ship_world_motion SET system_id = '${ACUBENS.id}', x = ${Number(x).toFixed(1)}, y = ${Number(y).toFixed(1)}, heading = ${Number(h).toFixed(3)}, cell_x = ${c.cellX}, cell_y = ${c.cellY}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${ship}'`);
  sql(`DELETE FROM ship_transit WHERE ship_id = '${ship}'`); sql(`UPDATE world_admission SET system_id = '${ACUBENS.id}' WHERE character_id = '${id}'`); }
if (what === "heal") { sql(`DELETE FROM ship_component_damage WHERE ship_id = '${a[0]}'`); sql(`DELETE FROM ship_voxel_damage WHERE ship_id = '${a[0]}'`); }
if (what === "cargo") { const ship = a[0]!, plan = prefabById(STARTER_PREFAB_ID)!, deck = sql(`SELECT deck_id FROM game_ship_access WHERE ship_id = '${ship}'`).split("\n")[2]!.replace(/[" ]/g, ""), [x, y] = prefabCargoGrids(plan)[0]!.rect;
  sql(`INSERT INTO ship_cargo_container (id, ship_id, deck_id, size_class, x, y, base_z_m, quarter_turns, label, revision, updated_micros) VALUES ('play-crate', '${ship}', '${deck}', 'cargo-crate-small', ${x.toFixed(2)}, ${y.toFixed(2)}, 0.0, 0, 'Crate', 1, 0)`);
  sql(`INSERT INTO inventory_container (id, character_id, parent_item_id, kind, name, width, height, max_mass_kg, capacity_litres, amount_litres, liquid_type, ship_id, local_x, local_y, carried) VALUES ('play-crate', '', '', 'grid', 'Crate', 8, 4, 1000.0, 0.0, 0.0, '', '${ship}', 0.0, 0.0, false)`);
  sql(`INSERT INTO inventory_item (id, character_id, definition_id, container_id, equipment_slot, x, y, rotated, quantity) VALUES ('play-ore', '', 'iron-ore', 'play-crate', '', 0, 0, false, 20)`); console.log("cargo aboard"); }

if (what === "pad-station") { const [x, y, system, id] = a as string[]; const s = (v: unknown) => JSON.stringify(v);
  operatorCall(url, db, "operator_place_station", ...["pad" + Date.now(), "keystone-test", KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision, system, "Keystone", "federation", Number(x), Number(y), 0, "testers"].map(s));
  operatorCall(url, db, "operator_set_station_tester", ...["pt" + Date.now(), id, true].map(s)); }
if (what === "tumbe-station") { const [x, y, system, id] = a as string[]; const s = (v: unknown) => JSON.stringify(v);
  operatorCall(url, db, "operator_place_station", ...["pad" + Date.now(), "tumbe-test", "tumbe", 3, system, "Tumbe", "industrial", Number(x), Number(y), 0, "testers"].map(s));
  operatorCall(url, db, "operator_set_station_tester", ...["pt" + Date.now(), id, true].map(s)); }
if (what === "move") { const [ship, x, y, h] = a, c = spatialCell({ x: Number(x), y: Number(y) });
  sql(`UPDATE ship_world_motion SET x = ${Number(x).toFixed(2)}, y = ${Number(y).toFixed(2)}, heading = ${Number(h).toFixed(4)}, cell_x = ${c.cellX}, cell_y = ${c.cellY}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${ship}'`); }
import { prefabEvaModel } from "__REPO__/packages/sim/src/eva";
if (what === "door") { const e = prefabEvaModel(prefabById(a[0]!)!, STARTER_CATALOG).entries.find((e) => e.id === a[1])!; console.log(JSON.stringify({ inside: e.inside, normal: e.normal })); }
import { prefabWalkRoute } from "__REPO__/packages/sim/src/prefab-construction";
if (what === "arm") sql(`INSERT INTO ship_ammo_test (ship_id, character_id, enabled) VALUES ('${a[0]}', '${a[1]}', true)`);
if (what === "bare") sql(`UPDATE shield_sector SET charge_hp = 0.0, recharge_at_micros = 9000000000000000 WHERE ship_id = '${a[0]}'`);
if (what === "route") { const plan = prefabById(STARTER_PREFAB_ID)!, to = prefabPilotPose(prefabFlightModel(plan, STARTER_CATALOG).station!).approach;
  console.log(JSON.stringify(prefabWalkRoute(plan, STARTER_CATALOG, [Number(a[0]), Number(a[1])], [to[0], to[1]]))); }
if (what === "foe") {
  // A second player: sits at the helm of a ship beside the first one and fires when a file says so.
  const { DbConnection, tables } = await import("__REPO__/packages/net/src/generated"), { stationPlayer } = await import("__REPO__/scripts/station-smoke"), { takeSeat } = await import("__REPO__/scripts/station-dock-smoke"), { existsSync, readFileSync } = await import("node:fs");
  const until = async (test: () => unknown, label: string, s = 200) => { for (const end = Date.now() + s * 1000; !test(); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw Error("foe: " + label); console.log("foe ok", label); };
  const client = async () => { let ready = false, token = ""; const connection = DbConnection.builder().withUri(url).withDatabaseName(db).onConnect((c, _i, t) => { token = t; c.subscriptionBuilder().onApplied(() => (ready = true)).subscribe([tables.ownCharacters, tables.ownShips, tables.ownStations, tables.ownAuthoredFlights, tables.ownAuthoredFlightPhysics, tables.ownShipPower, tables.ownConstructionLocation, tables.ownWorldAdmission, tables.ownGameShipAccess, tables.ownInteractions, tables.visibleShipMotion] as never); }).build(); await until(() => ready, "connected"); return { connection, token }; };
  const p = await stationPlayer(client as never, until as never, "Fixture Two"), ship = p.actor().shipId, [x, y, h] = a.slice(1).map(Number) as [number, number, number], c = spatialCell({ x, y });
  sql(`UPDATE ship_world_motion SET x = ${x.toFixed(2)}, y = ${y.toFixed(2)}, heading = ${h.toFixed(4)}, cell_x = ${c.cellX}, cell_y = ${c.cellY}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${ship}'`);
  await new Promise((r) => setTimeout(r, 1500)); await takeSeat(p); operatorSql(url, db, `INSERT INTO ship_ammo_test (ship_id, character_id, enabled) VALUES ('${ship}', '${p.actor().id}', true)`); console.log("FOE READY", ship);
  let n = 0, last = "";
  for (;;) {
    const order = existsSync(a[0]!) ? readFileSync(a[0]!, "utf8").trim() : "";
    if (order === "end") break;
    if (order === "fire") for (const mountId of ["turret", "guns-a", "guns-b"]) await p.c.reducers.fireShipMountAt({ shipId: ship, mountId, operationId: "foe" + Date.now() + "-" + ++n, localHeading: 0.05 * Math.sin(n * 0.7) }).catch((e: unknown) => { const why = String(e).slice(0, 90); if (why !== last) console.log("foe", (last = why)); });
    await new Promise((r) => setTimeout(r, 140));
  }
  p.c.disconnect(); process.exit(0);
}

import { prefabShipObjects } from "__REPO__/packages/sim/src/prefab-deck-objects";
import { planRectToShip } from "__REPO__/packages/sim/src/prefab-deck-objects";
const mounts = (id: string) => Object.fromEntries(prefabShipObjects(prefabById(id)!, STARTER_CATALOG).filter((o) => o.id.startsWith("mount:")).map((o) => { const c = planRectToShip(prefabById(id)!, [o.min[0], o.min[1], o.max[0], o.max[1]]); return [o.id.slice(6), { at: [(c[0]![0] + c[2]![0]) / 2, (c[0]![1] + c[2]![1]) / 2], component: o.componentId, attach: o.attach }]; }));
const pose = (id: string) => prefabPilotPose(prefabFlightModel(prefabById(id)!, STARTER_CATALOG).station!).approach;
if (what === "mounts") console.log(JSON.stringify(mounts(a[0]!)));
const teleport = (who: string, id: string) => { const [x, y] = pose(id); sql(`UPDATE character SET local_x = ${x.toFixed(3)}, local_y = ${y.toFixed(3)} WHERE id = '${who}'`); };
if (what === "to-helm") teleport(a[0]!, a[1]!);
/** ship, prefab, mount, hp: as if it had been hit before. */
if (what === "hurt") for (const m of a[2]!.split(",")) { const c = mounts(a[1]!)[m]!; sql(`DELETE FROM ship_component_damage WHERE id = '${a[0]}|mount:${m}'`);
  sql(`INSERT INTO ship_component_damage (id, ship_id, object_id, component_id, catalog, hp, max_hp, state, performance, revision, updated_micros, vital_micros) VALUES ('${a[0]}|mount:${m}', '${a[0]}', 'mount:${m}', '${c.component}', '${STARTER_CATALOG.revision}', ${Number(a[3]).toFixed(1)}, 1000.0, '${Number(a[3]) > 0 ? "damaged" : "destroyed"}', ${Number(a[3]) > 0 ? "0.4" : "0.0"}, 1, 1, 0)`); }
if (what === "foe2") {
  const [file, X, Y, H, prefab, name] = a as string[], x = Number(X), y = Number(Y), h = Number(H);
  const { DbConnection, tables } = await import("__REPO__/packages/net/src/generated"), { stationPlayer } = await import("__REPO__/scripts/station-smoke"), { acquireNativePilot } = await import("__REPO__/scripts/native-starter-smoke"), { existsSync, readFileSync } = await import("node:fs");
  operatorCall(url, db, "operator_set_starter_prefab", JSON.stringify("s" + Date.now()), JSON.stringify(prefab), JSON.stringify(STARTER_CATALOG.revision), "false");
  const until = async (test: () => unknown, label: string, s = 200) => { for (const end = Date.now() + s * 1000; !test(); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw Error("foe: " + label); console.log("foe ok", label); };
  const client = async () => { let ready = false, token = ""; const connection = DbConnection.builder().withUri(url).withDatabaseName(db).onConnect((c: any, _i: any, t: string) => { token = t; c.subscriptionBuilder().onApplied(() => (ready = true)).subscribe([tables.ownCharacters, tables.ownShips, tables.ownStations, tables.ownAuthoredFlights, tables.ownAuthoredFlightPhysics, tables.ownShipPower, tables.ownConstructionLocation, tables.ownWorldAdmission, tables.ownGameShipAccess, tables.ownInteractions, tables.visibleShipMotion] as never); }).build(); await until(() => ready, "connected"); return { connection, token }; };
  const p = await stationPlayer(client as never, until as never, name!), ship = p.actor().shipId, c = spatialCell({ x, y });
  sql(`UPDATE ship_world_motion SET x = ${x.toFixed(2)}, y = ${y.toFixed(2)}, heading = ${h.toFixed(4)}, cell_x = ${c.cellX}, cell_y = ${c.cellY}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${ship}'`);
  await new Promise((r) => setTimeout(r, 1500));
  for (let i = 0; ; i++) try { teleport(p.actor().id, prefab!); await new Promise((r) => setTimeout(r, 600)); await acquireNativePilot(p.c); break; } catch (e) { console.log("foe seat", String(e).slice(0, 200)); if (i > 12) throw e; await new Promise((r) => setTimeout(r, 1500)); }
  sql(`INSERT INTO ship_ammo_test (ship_id, character_id, enabled) VALUES ('${ship}', '${p.actor().id}', true)`);
  console.log("FOE READY", name, ship);
  const guns = mounts(prefab!); let n = 0, last = "", ok = 0;
  for (;;) {
    let o: any = {}; try { o = JSON.parse(readFileSync(file!, "utf8")); } catch {}
    if (o.end) break;
    if (o.fly) { const m: any = p.c.db.visibleShipMotion.shipId.find(ship); if (m) {
      let turn = o.fly.turn ?? 0, throttle = o.fly.throttle ?? 0;
      if (o.fly.to) { const e0 = Math.atan2(-(o.fly.to[0] - m.x), o.fly.to[1] - m.y) - m.heading, e = Math.atan2(Math.sin(e0), Math.cos(e0)); turn = Math.max(-1, Math.min(1, 1.6 * e - 0.8 * (m.omega ?? 0))); throttle = Math.abs(e) < 0.35 ? throttle : 0; }
      (globalThis as any).seq = ((globalThis as any).seq ?? 10n ** 12n) + 1n; p.c.reducers.setIntent({ sequence: (globalThis as any).seq, throttle, turn, dx: 0, dy: 0, sprint: false }).catch((e: unknown) => { const why = "fly " + String(e).slice(0, 90); if (why !== last) console.log("foe", name, (last = why)); }); } }
    for (const id of o.guns ?? []) { const g = guns[id]!, mx = x + Math.cos(h) * g.at[0]! - Math.sin(h) * g.at[1]!, my = y + Math.sin(h) * g.at[0]! + Math.cos(h) * g.at[1]!, dx = o.at[0] + (Math.random() - 0.5) * (o.wide ?? 6) - mx, dy = o.at[1] + (Math.random() - 0.5) * (o.wide ?? 6) - my;
      const shot = { shipId: ship, mountId: id, operationId: crypto.randomUUID(), localHeading: Math.atan2(-dx, dy) - h, aimM: Math.hypot(dx, dy) };
      (/missile/.test(g.component!) ? p.c.reducers.launchShipMissileAtPoint({ ...shot, targetShipId: "", variant: "standard", payload: "he" }) : p.c.reducers.fireShipMountAtPoint(shot)).then(() => { if (!ok++) console.log("foe fires", name, id); }, (e: unknown) => { const why = id + " " + String(e).slice(0, 90); if (why !== last && ++n < 25) console.log("foe", name, (last = why)); }); }
    await new Promise((r) => setTimeout(r, 160));
  }
  p.c.disconnect(); console.log("FOE LEFT", name); process.exit(0);
}
if (what === "cool") sql(`UPDATE ship_weapon_cycle SET heat_j = 0.0 WHERE ship_id = '${a[0]}'`);
import { writeShipWounds } from "__REPO__/packages/sim/src/ship-wounds";
/** ship, lost mounts: broken up, as after its last core. */
if (what === "lose") { sql(`DELETE FROM ship_wound WHERE ship_id = '${a[0]}'`); sql(`INSERT INTO ship_wound (ship_id, wounds) VALUES ('${a[0]}', '${writeShipWounds([], (a[1] ?? "").split(",").filter(Boolean), true, {}, true)}')`); }
