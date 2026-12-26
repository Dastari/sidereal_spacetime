/** Film of a landing pad, never committed to the game. The game's own world and the client's own reading of
 * the server's rows, with rows written here by the server's rules (`padMotion`, `stepStationWays`).
 * `__film.at(t)` sets everything for one moment. */
let clock = 1000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
const WALL = Date.UTC(2026, 11, 26, 9);
Date.now = () => WALL + clock;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) { clock += ms; for (const run of waiting.splice(0)) run(clock); }
let dice = 1;
Math.random = () => { dice = Math.imul(dice ^ (dice >>> 15), 0x2c1b3c6d) + 0x6d2b79f5; return ((dice ^ (dice >>> 13)) >>> 0) / 0x100000000; };
const w = window as any, q = new URLSearchParams(location.search);
const micros = (s: number) => BigInt(Math.round((WALL + s * 1000) * 1000));

const PAD_ID = q.get("berth") ?? "P1";
async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { prefabById } = await import("@sidereal/content/prefabs");
  const { defaultPrefabComponentCatalog } = await import("@sidereal/content/ship-prefab-catalog");
  const ST = q.get("st") ?? "keystone", FACTION = q.get("faction") ?? "federation"; const plans = { ...(await import("@sidereal/content/station-plan")), ...(await import("@sidereal/content/station-tumbe-old")) } as any, plan = plans[q.get("plan") ?? "KEYSTONE_PAD_PLAN"];
  const { prefabConstructionDocument } = await import("@sidereal/sim/prefab-construction");
  const { compilePrefabFlight } = await import("@sidereal/sim/prefab-handling");
  const { prefabExteriorAssetId } = await import("@sidereal/sim/ship-exterior");
  const { berthFrame, fitBerth, motionInStation, shipDockProfile, STATION_DOCKING } = await import("@sidereal/sim/station-docking");
  const { rotate } = await import("@sidereal/sim/eva");
  const { stationStructure, stationDeckId } = await import("@sidereal/sim/station-structure");
  const { stationWaysOf, wingPlace } = await import("@sidereal/sim/station-ways-passages");
  const { stepStationWays } = await import("@sidereal/sim/station-ways-step");
  const { PAD, padStairs, padStand } = await import("@sidereal/sim/station-pad");
  const { stationDockingScene } = await import("../../apps/client/src/station-docking");
  const { publishedExteriorModels } = await import("../../apps/client/src/eva");
  const { characterEquipmentFromInventory, inventoryDefinition } = await import("@sidereal/content/inventory");
  void motionInStation;
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = Number(q.get("w")) || innerWidth; canvas.height = Number(q.get("h")) || innerHeight;
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px`;

  const HOME = { x: 612000, y: 540000, heading: 0 };
  const doc = prefabById(q.get("ship") ?? "fed.m.wayfarer-plan")!, catalog = defaultPrefabComponentCatalog(),
    construction = prefabConstructionDocument(doc, catalog), SHIP: string = construction.layout.id,
    actuators = compilePrefabFlight(doc, catalog).actuators as any[],
    assetId = prefabExteriorAssetId(doc.id), revision = BigInt(doc.revision),
    model = publishedExteriorModels(assetId, revision)!.eva,
    station = stationStructure(plan.id, plan.revision)!, ways = stationWaysOf(station),
    found = fitBerth(plan, PAD_ID, shipDockProfile(model, doc.sizeClass as never));
  if (!found.ok) throw Error("does not fit: " + found.code);
  const { pose, entryId } = found.fit as any, door = model.entries.find((e: any) => e.id === entryId)!;
  const isPad = plan.berths.find((b: any) => b.id === PAD_ID).kind === "pad", stairs = isPad ? padStairs(pose, door, padStand(model)) : { heightM: () => 0, top: [0, 0] } as any, n = rotate(door.normal, pose.heading), hatch = rotate(door.hatch, pose.heading);
  w.__info = { pose, entryId, hatch, n, half: berthFrame(plan, plan.berths.find((b) => b.id === PAD_ID)!), sec: STATION_DOCKING };

  // ---- the rows this player is sent
  type Row = Record<string, any>;
  const db: Record<string, any> = {}, rows: Record<string, Row[]> = {};
  const KEYS: Record<string, string> = { visibleStations: "stationId", ownStationBerth: "shipId", visibleShipMotion: "shipId", visibleShipDescriptions: "shipId", ownShips: "id" };
  const real = new Proxy(db, { get: (_t, name: string) => {
    const list = () => rows[name] ?? [], key = KEYS[name] ?? "id", find = { find: (id: string) => list().find((r) => r[key] === id) };
    return { iter: () => list()[Symbol.iterator](), count: () => BigInt(list().length), [key]: find, shipId: find, stationId: find, id: find };
  } }) as never;
  const host = { stationId: ST, planId: plan.id, planRevision: plan.revision, name: plan.name, factionId: FACTION, systemId: "sol", revision: 1n, ...HOME };
  const me = { id: "me", connected: true, shipId: SHIP, localX: 0, localY: 0 };
  Object.assign(rows, { visibleStations: [host], ownCharacters: [me], visibleShipDescriptions: [{ shipId: SHIP, publishedExteriorAssetId: assetId, appearanceRevision: revision, displayName: doc.name }], ownShips: [{ id: SHIP }] });
  let phase = "assigned", since = 0;
  const ship = { x: 0, y: 0, heading: pose.heading, vx: 0, vy: 0 };
  let walker: { at: [number, number]; deck: number } | undefined;
  function writeRows() {
    const motion = { shipId: SHIP, systemId: "sol", x: HOME.x + ship.x, y: HOME.y + ship.y, heading: ship.heading, vx: ship.vx, vy: ship.vy, omega: 0, serverTick: 0n };
    rows.visibleShipMotion = [motion];
    const claim = { shipId: SHIP, stationId: host.stationId, berthId: PAD_ID, phase, phaseMicros: micros(since), moveSeconds: CLAMP_S, entryId, toX: pose.x, toY: pose.y, toHeading: pose.heading, collarM: 0, shiftM: 0, revision: 1n };
    rows.ownStationBerth = phase ? [claim] : [];
    const below = isPad && (phase === "docked" || phase === "releasing");
    rows.visibleStationBerths = phase && !below ? [{ key: `${ST}/${PAD_ID}`, stationId: host.stationId, berthId: PAD_ID, state: phase, shipId: phase === "assigned" ? "" : SHIP, phaseMicros: micros(since), collarM: 0, shiftM: 0, revision: 1n }] : [];
    rows.ownStationVisit = walker ? [{ characterId: "me", stationId: host.stationId, visitId: "v", deck: walker.deck, z: 0, linkId: "", returnShipId: SHIP, hangarId: walker.deck === -1 && station.roomAt(-1, ...walker.at)?.id.startsWith("own-") ? SHIP : "", revision: 1n }] : [];
    // What the server sends to who walks on the station (`ownHangars` in hangar-guests.ts).
    rows.ownHangars = walker && phase && isPad ? [{ ...claim, mine: true, shipName: "", ownerName: "", enters: true, guests: [] }] : [];
    me.shipId = walker ? host.stationId : SHIP;
    [me.localX, me.localY] = walker?.at ?? [0, 0];
    // The ship's own door stands open while the stairs are out.
    rows.visibleShipLogic = [];
  }
  const CLAMP_S = 2.5;

  // ---- the renderer
  const listeners = new Set<() => void>();
  const store = {
    getSnapshot: () => ({ epoch: 1, shipMotion: [{ shipId: SHIP }], shipDescription: rows.visibleShipDescriptions }),
    subscribeTable: (_: string, f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    sampleShip: (id: string) => (id === SHIP ? { ...rows.visibleShipMotion![0], systemId: "sol" } : undefined),
  };
  const entryOpen = () => phase === "docked" && clock / 1000 - since > STATION_DOCKING.collarSeconds;
  let scene: any, shot: any, error = "", inside = false;
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: {
      bodies: () => [],
      docks: () => stationDockingScene(real, inside),
      ships: { store: store as never, localShipId: () => (walker ? undefined : SHIP), exteriorLogic: () => new Map(entryOpen() ? [[SHIP, { doors: new Map([[entryId, true]]), panels: new Map() }]] : []) },
    },
    construction: { instanceId: SHIP, documentJson: JSON.stringify(construction), deckId: construction.layout.decks?.[0]?.id ?? "deck-0" },
    ownedVesselId: SHIP,
    onScene: (s) => { scene = w.__scene = s; },
    onLoadError: (m) => (error = w.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera(camera) {
      if (!shot) return;
      if (shot.radius) camera.radius = shot.radius;
      if (shot.beta !== undefined) camera.beta = shot.beta;
      if (shot.alpha !== undefined) camera.alpha = shot.alpha;
      if (shot.up) camera.target.y += shot.up;
      if (shot.shift) { camera.target.x += shot.shift[0]; camera.target.z += shot.shift[1]; }
      if (shot.fov) camera.fov = shot.fov;
    },
  } as never);
  if (error) throw Error(error);
  const worn = characterEquipmentFromInventory(["chest", "legs", "boots", "gloves", "belt"].map((part) => { const definitionId = `crew-marine-${part}`; return { definitionId, equipmentSlot: inventoryDefinition(definitionId)?.equipSlot }; }) as never);
  const look = { bodyType: "male", weapon: "none", equippedComponents: worn } as never;

  // ---- doors of the station, by the server's rule
  const doorState = new Map<string, any>();
  const live = { door: (id: string) => doorState.get(id), lift: () => undefined, gate: () => undefined };
  const others: { id: string; at: [number, number]; from: [number, number]; to: [number, number]; start: number }[] = [];
  function stepDoors() {
    const people = [walker && { id: "me", at: walker.at }, ...others].flatMap((p) => {
      const place = p && wingPlace(station, { deck: walker?.deck ?? -1, x: p.at[0], y: p.at[1] });
      return place ? [{ ...place, id: p.id, staff: true }] : [];
    });
    const changes = stepStationWays(ways, live as never, { people: people as never, doors: doorState.keys(), lifts: [], gates: [] }, micros(clock / 1000));
    for (const [id, next] of changes.doors) if (next) doorState.set(id, next); else doorState.delete(id);
  }
  let doorRows: any[] = [], doorKey = "";
  const readDoors = () => {
    const rowsNow = [...doorState].map(([wayId, d]) => ({ wayId, open: d.open, fromOpen: d.from, sinceMicros: d.since, locked: d.locked, refused: d.refused })), key = JSON.stringify(rowsNow, (_k, v) => (typeof v === "bigint" ? String(v) : v));
    if (key !== doorKey) { doorKey = key; doorRows = rowsNow; }
    return doorRows;
  };
  const none: never[] = [];

  const shown = { x: 0, y: 0 }, foot = { x: 0, y: 0 };
  const state: any = {};
  function push(dt: number, thrust = { main: 0, retro: 0 }) {
    writeRows();
    const k = 1 - Math.exp(-Math.min(Math.max(dt, 1e-3), 0.1) * 18), glide = (from: number, to: number) => from + (to - from) / k;
    const base = { inspect: false, grid: false, sprinting: false, selfCharacterId: "me", heldItem: null, crewAppearance: look, vistaId: "orion-veil", stations: [{ ...host, id: host.stationId }], shopPurchase: { shopId: "", count: 0 } };
    if (walker) {
      const [x, y] = walker.at;
      Object.assign(state, base, {
        x: HOME.x, y: HOME.y, heading: 0, vx: 0, vy: 0, localX: x, localY: y, interior: true, seated: false, flightActuators: [],
        constructionDeckId: stationDeckId(host.stationId, walker.deck), constructionSupportElevation: station.decks.get(walker.deck)!.elevationM, berthHeading: undefined,
        stationWays: { visit: `me/${ST}/v`, deck: walker.deck, doors: readDoors(), lifts: none, gates: none },
        crewmates: others.map((p) => ({ id: p.id, name: p.id, localX: p.at[0], localY: p.at[1], elevation: station.decks.get(walker!.deck)!.elevationM, connected: true, sprinting: false, seated: false, dead: false, aimActive: false, aimAngle: 0, shotSequence: 0n, appearance: look, heldItem: null })),
      });
    } else {
      const wx = HOME.x + ship.x, wy = HOME.y + ship.y;
      Object.assign(state, base, {
        x: Math.abs(wx - shown.x) > 100 ? wx : glide(shown.x, wx), y: Math.abs(wy - shown.y) > 100 ? wy : glide(shown.y, wy), heading: ship.heading, vx: ship.vx, vy: ship.vy, localX: 0, localY: 0, interior: false, seated: true,
        constructionDeckId: undefined, constructionSupportElevation: undefined, stationWays: undefined, crewmates: [],
        berthHeading: ["clamping", "sinking", "docked", "releasing", "rising"].includes(phase) ? 0 : undefined,
        flightActuators: actuators.map((a) => ({ ...a, throttle: Math.cos(a.rotation) > 0.99 ? thrust.main : Math.cos(a.rotation) < -0.99 ? thrust.retro : 0 })),
      });
      shown.x = wx; shown.y = wy;
    }
    void foot;
    world.update({ ...state });
  }
  const breath = () => new Promise((r) => setTimeout(r, 4));
  const settle = async (frames: number, ms = 1) => { for (let i = 0; i < frames; i++) { push(ms / 1000); tick(ms); await breath(); } };
  Object.assign(w, { __film: {
    PAD, pose, stairs, world, rows, state, station,
    set(next: any) { if (next.phase !== undefined) phase = next.phase; if (next.seconds !== undefined) since = clock / 1000 - next.seconds; if (next.ship) Object.assign(ship, next.ship); if ("walker" in next) walker = next.walker; if ("inside" in next) inside = next.inside; if ("shot" in next) shot = next.shot; if (next.others) others.splice(0, others.length, ...next.others); },
    settle,
    frame(dt: number, thrust?: any) { if (walker) stepDoors(); push(dt, thrust); tick(dt * 1000); },
    async vessel(where: "ship" | "station") {
      const input: any = where === "station" ? { ownedVesselId: undefined, station: { id: host.stationId, planId: plan.id, planRevision: plan.revision, factionId: FACTION } } : { ownedVesselId: SHIP, construction: { instanceId: SHIP, documentJson: JSON.stringify(construction), deckId: construction.layout.decks?.[0]?.id ?? "deck-0" }, authoredFlightEffects: true };
      let done: any; world.setVessel(input).then((v: any) => (done = v), (e: any) => (done = String(e)));
      for (let i = 0; i < 4000 && done === undefined; i++) await settle(1);
      return String(done);
    },
    now: () => clock / 1000, doors: () => doorRows, scene: () => scene, docks: () => stationDockingScene(real, inside),
    toWalk: (p: [number, number]) => stairs.heightM(p),
  } });
  w.__ready = true;
}
main().catch((e) => { console.error(e); w.__error = String(e?.stack ?? e); });
const pump = setInterval(() => { if (w.__ready || w.__error) clearInterval(pump); else tick(16); }, 4);
