/**
 * Revision- and motion-keyed caches for per-frame scene/UI callbacks in App.tsx.
 *
 * Every table a cached function can read from `DbConnection["db"]` is declared
 * explicitly below and mapped to its revision domain in `@sidereal/net`
 * (`GAME_TABLE_DOMAINS` / `SHARED_SUPPLEMENTARY_TABLE_DOMAINS`). Tables without
 * a revision domain (`visibleShipMotion`) and time-driven animations (cargo
 * beams, delivery ships, visitor shuttles, landing pads/lifts/stairs, active
 * jump gates and jump drives, door travel) are checked explicitly so the cache
 * never returns a stale frame.
 */
import {
  GAME_TABLE_DOMAINS,
  SHARED_SUPPLEMENTARY_TABLE_DOMAINS,
  type DbConnection,
  type DomainRevisions,
  type RevisionDomain,
} from "@sidereal/net";
import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import type { ActionTipRow } from "@sidereal/canvas-ui/kit";
import { berthHoldsShip } from "@sidereal/sim/station-docking";
import { activeCharacter } from "./character-roster";
import { jumpGateScene } from "./jump-gate";
import type { ObjectTip } from "./object-tip";
import type { PrefabLiveState } from "./prefab-objects";
import { stationDockingScene } from "./station-docking";
import { around } from "./station-near";

type Db = DbConnection["db"];
type DockScene = ReturnType<typeof stationDockingScene>;
type GateScene = ReturnType<typeof jumpGateScene>;
export type DockCargoPlan = NonNullable<NonNullable<DockScene>["cargoPlan"]> & {
  stationId: string;
};
export interface ScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type RevisionedTableKey =
  | keyof typeof GAME_TABLE_DOMAINS
  | keyof typeof SHARED_SUPPLEMENTARY_TABLE_DOMAINS;

/** Polled tables whose updates do not bump any `DomainRevisions` counter. */
export const UNREVISIONED_SCENE_TABLES = ["visibleShipMotion"] as const;
export type UnrevisionedSceneTableKey =
  (typeof UNREVISIONED_SCENE_TABLES)[number];

/** Looks up the revision domain of a subscribed table from `@sidereal/net`. */
export function domainOfTable(table: RevisionedTableKey): RevisionDomain {
  if (table in GAME_TABLE_DOMAINS) {
    return GAME_TABLE_DOMAINS[table as keyof typeof GAME_TABLE_DOMAINS];
  }
  return SHARED_SUPPLEMENTARY_TABLE_DOMAINS[
    table as keyof typeof SHARED_SUPPLEMENTARY_TABLE_DOMAINS
  ];
}

/** Derives the sorted, deduplicated revision domain list for a table set. */
export function domainsForTables(
  tables: readonly RevisionedTableKey[],
): readonly RevisionDomain[] {
  const unique = new Set<RevisionDomain>();
  for (const table of tables) unique.add(domainOfTable(table));
  return [...unique].sort();
}

function revisionFingerprint(
  revisions: DomainRevisions,
  domains: readonly RevisionDomain[],
): string {
  let out = "";
  for (let i = 0; i < domains.length; i++) {
    if (i > 0) out += "|";
    out += revisions[domains[i]!];
  }
  return out;
}

// ------------------------------------------------------------------ docks

/** Every revisioned table read by `stationDockingScene` and its helpers. */
export const DOCK_SCENE_TABLES = [
  "ownCharacters",
  "ownActiveCharacter",
  "ownConstructionInstances",
  "ownStationVisit",
  "visibleStations",
  "ownStationPower",
  "ownStationBerth",
  "visibleStationBerths",
  "visibleStationHatches",
  "visibleStationCargo",
  "visibleDeliveryShips",
  "ownHangars",
  "ownEvaBody",
  "ownStationWarnings",
  "ownShipAutopilot",
  "visibleShipLogic",
  "visibleShipDescriptions",
] as const satisfies readonly RevisionedTableKey[];

export const DOCK_SCENE_DOMAINS = domainsForTables(DOCK_SCENE_TABLES);

/** `visitor-shuttles.ts` refreshes its clock-driven visitor schedule every 1000 ms. */
const SHUTTLE_POLL_MS = 1000;

/** Pad/collar phases whose geometry advances continuously with `serverSeconds`. */
const ANIMATED_BERTH_PHASES = new Set([
  "clamping",
  "sinking",
  "rising",
  "departing",
  "releasing",
]);

function dockSceneMotionKey(db: Db): string {
  const actor = activeCharacter(db);
  if (!actor?.connected) return "";
  const visit = [...db.ownStationVisit.iter()].find(
    (row) => row.characterId === actor.id,
  );
  const shipId = visit?.returnShipId ?? actor.shipId;
  const own = shipId ? db.visibleShipMotion.shipId.find(shipId) : undefined;
  const parts: string[] = [
    actor.id,
    shipId,
    visit?.stationId ?? "",
    own ? `${own.x},${own.y},${own.heading}` : "",
  ];
  if (visit) {
    // `berthsForWalker` reads `visibleShipMotion` for every berthed ship at the visited station.
    for (const row of db.visibleStationBerths.iter()) {
      if (row.stationId !== visit.stationId || !berthHoldsShip(row.state))
        continue;
      const m = db.visibleShipMotion.shipId.find(row.shipId);
      parts.push(m ? `${row.shipId}:${m.x},${m.y},${m.heading}` : row.shipId);
    }
    if (visit.hangarId) {
      const m = db.visibleShipMotion.shipId.find(visit.hangarId);
      parts.push(
        m
          ? `h:${visit.hangarId}:${m.x},${m.y},${m.heading}`
          : `h:${visit.hangarId}`,
      );
    }
  }
  return parts.join(";");
}

function dockSceneTimeActive(db: Db, scene: DockScene): boolean {
  if (!scene) return false;
  // Active station or delivery cargo beams interpolate with serverSeconds.
  if (scene.cargo) return true;
  // Delivery ships at this station advance phase and crates with serverSeconds.
  for (const row of db.visibleDeliveryShips.iter()) {
    if (row.stationId === scene.stationId) return true;
  }
  // Landing pad lifts (`padMotion`) and boarding stairs (`collarExtension`) animate with serverSeconds.
  for (const row of db.visibleStationBerths.iter()) {
    if (
      row.stationId === scene.stationId &&
      ANIMATED_BERTH_PHASES.has(row.state)
    )
      return true;
  }
  const near = around(db);
  if (near?.claim && ANIMATED_BERTH_PHASES.has(near.claim.phase)) return true;
  const ownPadShips = new Set<string>();
  if (near?.claim) ownPadShips.add(near.claim.shipId);
  for (const row of db.ownHangars.iter()) {
    if (row.stationId === scene.stationId) {
      if (ANIMATED_BERTH_PHASES.has(row.phase)) return true;
      ownPadShips.add(row.shipId);
    }
  }
  if (
    scene.landed?.some(
      (ship) =>
        ship.stairs < 1 && (ship.stairs > 0 || ownPadShips.has(ship.shipId)),
    )
  )
    return true;
  // Clock-driven visitor shuttle present at this station: `deliveries.ships`
  // adds entries beyond active `visibleStationBerths` rows.
  let berthShips = 0;
  for (const row of db.visibleStationBerths.iter()) {
    if (
      row.stationId === scene.stationId &&
      row.state !== "closed" &&
      row.state !== "assigned" &&
      row.state !== "returning"
    )
      berthShips++;
  }
  if (scene.ships.length > berthShips) return true;
  return false;
}

export function createDockSceneCache() {
  let lastConn: DbConnection | null = null;
  let lastKey = "";
  let lastCargoPlan: DockCargoPlan | undefined = undefined;
  let lastScene: DockScene = undefined;
  let lastAtMs = -Infinity;

  return {
    reset() {
      const had = lastScene !== undefined;
      lastConn = null;
      lastKey = "";
      lastCargoPlan = undefined;
      lastScene = undefined;
      lastAtMs = -Infinity;
      return had;
    },
    get(
      conn: DbConnection,
      revisions: DomainRevisions,
      inside: boolean,
      cargoPlan: DockCargoPlan | undefined,
      nowMs = performance.now(),
    ): { scene: DockScene; recomputed: boolean; timeActive: boolean } {
      const revKey = revisionFingerprint(revisions, DOCK_SCENE_DOMAINS);
      const motionKey = dockSceneMotionKey(conn.db);
      const key = `${inside ? 1 : 0}|${revKey}|${motionKey}`;
      const timeActive = dockSceneTimeActive(conn.db, lastScene);
      const shuttleDue = nowMs - lastAtMs >= SHUTTLE_POLL_MS;
      if (
        !timeActive &&
        !shuttleDue &&
        lastConn === conn &&
        lastKey === key &&
        lastCargoPlan === cargoPlan
      ) {
        return { scene: lastScene, recomputed: false, timeActive: false };
      }
      const scene = stationDockingScene(conn.db, inside);
      if (scene && cargoPlan?.stationId === scene.stationId) {
        scene.cargoPlan = cargoPlan;
      }
      lastConn = conn;
      lastKey = key;
      lastCargoPlan = cargoPlan;
      lastScene = scene;
      lastAtMs = nowMs;
      return {
        scene,
        recomputed: true,
        timeActive: dockSceneTimeActive(conn.db, scene),
      };
    },
  };
}

// ------------------------------------------------------------------ gates

/** Every revisioned table read by `jumpGateScene` and its helpers. */
export const GATE_SCENE_TABLES = [
  "visibleTransitGates",
  "visibleShipJumpDrives",
  "ownCharacters",
  "ownActiveCharacter",
  "ownConstructionInstances",
  "visibleStations",
  "ownShipComponentDamage",
  "ownShipPower",
  "visibleShipDescriptions",
] as const satisfies readonly RevisionedTableKey[];

export const GATE_SCENE_DOMAINS = domainsForTables(GATE_SCENE_TABLES);

/** Gate phases whose visuals/waves/lights do not advance with server clock. */
const STATIC_GATE_PHASES = new Set([
  "standby",
  "denied",
  "fault",
  "power_loss",
  "cancelled",
]);

function gateSceneTimeActive(db: Db, scene: GateScene): boolean {
  if (scene) {
    if (scene.jump || scene.waves?.length || scene.gone?.length) return true;
    if (scene.drive && scene.drive.phase !== "standby") return true;
    if (
      scene.gates.some(
        (g) => !STATIC_GATE_PHASES.has(g.phase) || g.busy || g.arriving > 0,
      )
    )
      return true;
  }
  // Check raw rows too so a cross-system incoming gate in `cooldown` or any
  // active ship drive never gets stuck behind a cached standby snapshot.
  for (const gate of db.visibleTransitGates?.iter() ?? []) {
    if (!STATIC_GATE_PHASES.has(gate.phase)) return true;
  }
  for (const drive of db.visibleShipJumpDrives?.iter() ?? []) {
    if (drive.phase !== "standby") return true;
  }
  return false;
}

export function createGateSceneCache() {
  let lastConn: DbConnection | null = null;
  let lastKey = "";
  let lastScene: GateScene = undefined;

  return {
    reset() {
      const had = lastScene !== undefined;
      lastConn = null;
      lastKey = "";
      lastScene = undefined;
      return had;
    },
    get(
      conn: DbConnection,
      revisions: DomainRevisions,
    ): { scene: GateScene; recomputed: boolean; timeActive: boolean } {
      const revKey = revisionFingerprint(revisions, GATE_SCENE_DOMAINS);
      const aboard = activeCharacter(conn.db)?.shipId ?? "";
      const systemId =
        (aboard &&
          (
            conn.db.visibleShipMotion.shipId.find(aboard) ??
            conn.db.visibleStations.stationId.find(aboard)
          )?.systemId) ||
        "";
      const key = `${revKey}|${aboard}|${systemId}`;
      const timeActive = gateSceneTimeActive(conn.db, lastScene);
      if (!timeActive && lastConn === conn && lastKey === key) {
        return { scene: lastScene, recomputed: false, timeActive: false };
      }
      const scene = jumpGateScene(conn.db);
      lastConn = conn;
      lastKey = key;
      lastScene = scene;
      return {
        scene,
        recomputed: true,
        timeActive: gateSceneTimeActive(conn.db, scene),
      };
    },
  };
}

// ------------------------------------------------------------------ prefab details

/** Every revisioned table read to build `prefabDetailsOf(id)` in App.tsx. */
export const PREFAB_DETAILS_TABLES = [
  "ownConstructionInstances",
  "ownShips",
  "ownCharacters",
  "ownActiveCharacter",
  "ownConstructionLocation",
  "visibleShipLogic",
  "ownShipComponentDamage",
  "ownShipWeapons",
  "ownShipTanks",
  "ownShipSwitches",
  "ownRepairBays",
  "ownAuthoredFlightPowerFittings",
  "ownAuthoredFlightFittings",
  "ownAuthoredFlightActuators",
  "ownShipInventoryGrants",
  "ownInventoryItems",
  "ownShipCargoContainers",
] as const satisfies readonly RevisionedTableKey[];

export const PREFAB_DETAILS_DOMAINS = domainsForTables(PREFAB_DETAILS_TABLES);

export interface PrefabDetailsKeyInput {
  conn: DbConnection | null;
  revisions: DomainRevisions;
  shipId: string;
  role: "owner" | "passenger" | undefined;
  worksHere: boolean;
  ready: boolean;
  prefabShip: unknown;
  actor: { id?: string; localX?: number; localY?: number } | undefined;
  shipStores: PrefabLiveState["stores"];
  displayedOutputs: PrefabLiveState["throttles"];
  containers: readonly unknown[];
  visitInstanceId: string;
  visitDeckId: string;
  logicShipId: string | undefined;
  logicModel: unknown;
  travel: PrefabLiveState["travel"];
}

export function createPrefabDetailsCache() {
  let lastKey = "";
  let lastConn: DbConnection | null = null;
  let lastPrefabShip: unknown = undefined;
  let lastShipStores: PrefabLiveState["stores"] = undefined;
  let lastDisplayedOutputs: PrefabLiveState["throttles"] = undefined;
  let lastContainers: readonly unknown[] = [];
  let lastLogicModel: unknown = undefined;
  let context: PrefabLiveState | undefined;
  const map = new Map<string, ObjectDetailsState | undefined>();

  function sync(input: PrefabDetailsKeyInput) {
    const revKey = revisionFingerprint(input.revisions, PREFAB_DETAILS_DOMAINS);
    const travelKey = input.travel
      ? input.travel.map((d) => `${d.id}:${d.open}`).join(",")
      : "";
    const actorKey = input.actor
      ? `${input.actor.id ?? ""}:${input.actor.localX ?? ""},${input.actor.localY ?? ""}`
      : "";
    const key = [
      input.shipId,
      input.role ?? "",
      input.worksHere ? 1 : 0,
      input.ready ? 1 : 0,
      revKey,
      actorKey,
      input.visitInstanceId,
      input.visitDeckId,
      input.logicShipId ?? "",
      travelKey,
    ].join("|");
    if (
      lastKey !== key ||
      lastConn !== input.conn ||
      lastPrefabShip !== input.prefabShip ||
      lastShipStores !== input.shipStores ||
      lastDisplayedOutputs !== input.displayedOutputs ||
      lastContainers !== input.containers ||
      lastLogicModel !== input.logicModel
    ) {
      lastKey = key;
      lastConn = input.conn;
      lastPrefabShip = input.prefabShip;
      lastShipStores = input.shipStores;
      lastDisplayedOutputs = input.displayedOutputs;
      lastContainers = input.containers;
      lastLogicModel = input.logicModel;
      context = undefined;
      map.clear();
    }
  }

  return {
    get(
      id: string,
      input: PrefabDetailsKeyInput,
      buildContext: () => PrefabLiveState,
      compute: (ctx: PrefabLiveState) => ObjectDetailsState | undefined,
    ): ObjectDetailsState | undefined {
      sync(input);
      if (map.has(id)) return map.get(id);
      context ??= buildContext();
      const details = compute(context);
      map.set(id, details);
      return details;
    },
  };
}

// ------------------------------------------------------------------ objectTip

export interface CachedObjectTipResult {
  id?: string;
  name: string;
  note?: string;
  accent?: string;
  named?: boolean;
  rows: readonly ActionTipRow[];
  brief: boolean;
  leave?: ActionTipRow;
  anchor?: ScreenBox;
  avoid?: readonly ScreenBox[];
}

function sameBox(a: ScreenBox | undefined, b: ScreenBox | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

export function createObjectTipCache() {
  let kind: "none" | "eye" | "tip" = "none";
  let eyeId: string | undefined;
  let eyeName: string | undefined;
  let tip: ObjectTip | undefined;
  let taken = false;
  let interior = false;
  let eva = false;
  let anchor: ScreenBox | undefined;
  let player: ScreenBox | undefined;
  let result: CachedObjectTipResult | undefined;

  return {
    forEye(
      id: string,
      name: string,
      nextAnchor: ScreenBox | undefined,
    ): CachedObjectTipResult {
      if (
        kind === "eye" &&
        eyeId === id &&
        eyeName === name &&
        sameBox(anchor, nextAnchor) &&
        result
      )
        return result;
      kind = "eye";
      eyeId = id;
      eyeName = name;
      tip = undefined;
      anchor = nextAnchor;
      player = undefined;
      result = {
        name,
        rows: [],
        brief: false,
        named: true,
        anchor: nextAnchor,
      };
      return result;
    },
    forTip(
      nextTip: ObjectTip,
      nextTaken: boolean,
      nextInterior: boolean,
      nextEva: boolean,
      nextAnchor: ScreenBox | undefined,
      nextPlayer: ScreenBox | undefined,
      build: () => CachedObjectTipResult,
    ): CachedObjectTipResult {
      if (
        kind === "tip" &&
        tip === nextTip &&
        taken === nextTaken &&
        interior === nextInterior &&
        eva === nextEva &&
        sameBox(anchor, nextAnchor) &&
        sameBox(player, nextPlayer) &&
        result
      )
        return result;
      kind = "tip";
      eyeId = undefined;
      eyeName = undefined;
      tip = nextTip;
      taken = nextTaken;
      interior = nextInterior;
      eva = nextEva;
      anchor = nextAnchor;
      player = nextPlayer;
      result = build();
      return result;
    },
  };
}
