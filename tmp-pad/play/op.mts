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
  operatorCall(url, db, "operator_place_station", ...["pad" + Date.now(), "keystone-test", "keystone", 2, system, "Keystone", "federation", Number(x), Number(y), 0, "testers"].map(s));
  operatorCall(url, db, "operator_set_station_tester", ...["pt" + Date.now(), id, true].map(s)); }
if (what === "tumbe-station") { const [x, y, system, id] = a as string[]; const s = (v: unknown) => JSON.stringify(v);
  operatorCall(url, db, "operator_place_station", ...["pad" + Date.now(), "tumbe-test", "tumbe", 3, system, "Tumbe", "industrial", Number(x), Number(y), 0, "testers"].map(s));
  operatorCall(url, db, "operator_set_station_tester", ...["pt" + Date.now(), id, true].map(s)); }
if (what === "move") { const [ship, x, y, h] = a, c = spatialCell({ x: Number(x), y: Number(y) });
  sql(`UPDATE ship_world_motion SET x = ${Number(x).toFixed(2)}, y = ${Number(y).toFixed(2)}, heading = ${Number(h).toFixed(4)}, cell_x = ${c.cellX}, cell_y = ${c.cellY}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${ship}'`); }
import { prefabEvaModel } from "__REPO__/packages/sim/src/eva";
if (what === "door") { const e = prefabEvaModel(prefabById(a[0]!)!, STARTER_CATALOG).entries.find((e) => e.id === a[1])!; console.log(JSON.stringify({ inside: e.inside, normal: e.normal })); }
if (what === "guest") {
  const { DbConnection, tables } = await import("__REPO__/packages/net/src/generated"), { stationPlayer } = await import("__REPO__/scripts/station-smoke"), { stationStructure } = await import("__REPO__/packages/sim/src/station-structure"), { existsSync } = await import("node:fs");
  const until = async (test: () => unknown, label: string, s = 200) => { for (const end = Date.now() + s * 1000; !test(); await new Promise((r) => setTimeout(r, 100))) if (Date.now() > end) throw Error("guest: " + label); console.log("guest ok", label); };
  const client = async () => { let ready = false, token = ""; const connection = DbConnection.builder().withUri(url).withDatabaseName(db).onConnect((c, _i, t) => { token = t; c.subscriptionBuilder().onApplied(() => (ready = true)).subscribe([tables.ownCharacters, tables.ownShips, tables.visibleShipMotion, tables.ownHangars, tables.ownWorldAdmission] as never); }).build(); await until(() => ready, "connected"); return { connection, token }; };
  const p = await stationPlayer(client as never, until as never, "Fixture Two", stationStructure("keystone", 2)! as never), id = p.actor().id;
  operatorCall(url, db, "operator_set_station_tester", JSON.stringify("gt" + Date.now()), JSON.stringify(id), "true");
  operatorCall(url, db, "operator_place_character", JSON.stringify("gp" + Date.now()), JSON.stringify(id), JSON.stringify("keystone-test"), JSON.stringify("hangar-way"));
  await until(() => p.actor().shipId === "keystone-test", "on the station");
  await p.walkTo([[49, 23]]); console.log("guest at the lock", id, p.at());
  await until(() => p.c.db.ownHangars.count() > 0n, "let in", 900);
  await p.walkTo([[47, 23], [47, 15], [50, 15]]); console.log("guest inside", p.at());
  await until(() => existsSync(a[0]!), "asked to go", 900);
  await p.walkTo([[47, 15], [47, 23], [52, 23]]); console.log("guest outside", p.at());
  await new Promise((r) => setTimeout(r, 600000)); p.c.disconnect();
}
