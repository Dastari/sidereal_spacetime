/**
 * The ships that bring goods to a station (#999): one row a visit, and everything that moves is
 * worked out from the time by `@sidereal/sim/station-delivery-ship`. They fly among the ships of
 * other players, and can be inspected, but never attacked or boarded. The shuttles of the visitors
 * (`visitor-shuttles.ts`) fly the same way, without any row.
 */
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import {
  DELIVERY_ROUTES,
  type DeliveryRoute,
} from "@sidereal/content/shop-economy";
import type {
  RemoteShipSnapshot,
  RemoteShipStore,
} from "@sidereal/render/remote-exteriors";
import type { StationCargoRow } from "@sidereal/render/station-docking";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import {
  type DeliveryCrates,
  deliveryCratesAt,
  deliveryShipPhase,
  deliveryShipPose,
  sceneryEngines,
} from "@sidereal/sim/station-delivery-ship";
import { motionInWorld } from "@sidereal/sim/station-docking";
import { shuttleFit } from "@sidereal/sim/station-shuttles";
import { planOf } from "./station-plan";
import { shuttlePhaseAt, shuttlePoseAt, shuttlesNow } from "./visitor-shuttles";

type Db = DbConnection["db"];
type Row = NonNullable<ReturnType<Db["visibleDeliveryShips"]["id"]["find"]>>;
export const DELIVERY_SHIP_ID = "delivery:";

/** Server time (s) for a moment of the page's own clock (ms). On a station it is the clock that its
 * doors and its people keep, so a shuttle comes with the visitors also when the computer's clock is
 * wrong. Elsewhere the wall clock is put right when a message proves that it is slow. */
export function serverSeconds(db: Db, atMs: number) {
  const wall = (Date.now() - performance.now() + atMs) / 1000;
  if (aheadS !== undefined) return wall + aheadS;
  let sent = -Infinity;
  for (const { sentMicros } of db.visibleDeliveryShips.iter())
    sent = Math.max(sent, Number(sentMicros) / 1e6);
  late = Math.max(late, sent - wall);
  return wall + late;
}
let late = 0,
  /** How far the station's clock is before the computer's. */
  aheadS: number | undefined;
/** For each frame on a station: its clock, as its doors and people are drawn. */
export function keepStationTime(micros: bigint) {
  aheadS = (Number(micros) / 1000 - Date.now()) / 1000;
}

const planAt = (db: Db, stationId: string) => {
  const host = db.visibleStations.stationId.find(stationId),
    plan = host && planOf(host);
  return host && plan ? { host, plan } : undefined;
};
const crates = new WeakMap<Row, DeliveryCrates | undefined>();
function cratesOf(row: Row) {
  if (!crates.has(row))
    crates.set(
      row,
      row.crates ? (JSON.parse(row.crates) as DeliveryCrates) : undefined,
    );
  return crates.get(row);
}

const poseOf = (
  db: Db,
  row: Row,
  plan: Parameters<typeof deliveryShipPose>[0],
  atMs: number,
) =>
  row.berthId
    ? deliveryShipPose(
        plan,
        row.berthId,
        row,
        serverSeconds(db, atMs) - Number(row.arrivesMicros) / 1e6,
      )
    : undefined;

/** One ship of the scenery, whoever sent it. */
interface SceneryShip {
  id: string;
  /** Of one visit. */
  key: string;
  prefab: string;
  stationId: string;
  poseAt(
    plan: Parameters<typeof deliveryShipPose>[0],
    atMs: number,
  ): ReturnType<typeof deliveryShipPose>;
}
const SHUTTLE_ID = "shuttle:";
function sceneryShips(db: Db): SceneryShip[] {
  return [
    ...[...db.visibleDeliveryShips.iter()]
      .filter(({ berthId }) => berthId)
      .map((row) => ({
        id: DELIVERY_SHIP_ID + row.id,
        key: `${row.id}${row.arrivesMicros}`,
        prefab: DELIVERY_ROUTES[row.route as DeliveryRoute].ship,
        stationId: row.stationId,
        poseAt: (plan: Parameters<typeof poseOf>[2], atMs: number) =>
          poseOf(db, row, plan, atMs),
      })),
    ...shuttlesNow(db, serverSeconds(db, performance.now()) * 1000).map(
      (one) => ({
        id: SHUTTLE_ID + one.visit.id,
        key: one.visit.id,
        prefab: one.visit.ship,
        stationId: one.stationId,
        poseAt: (_plan: Parameters<typeof poseOf>[2], atMs: number) =>
          shuttlePoseAt(one, serverSeconds(db, atMs) * 1000),
      }),
    ),
  ];
}
export const isStationTraffic = (id: string) =>
  id.startsWith(DELIVERY_SHIP_ID) || id.startsWith(SHUTTLE_ID);

/** Use the same visit and flight window for the drawn hull and the inspector.
 * A delivery row can outlive the ship by many minutes while its crates remain. */
export function stationTrafficMotion(
  db: Db,
  id: string,
  atMs = performance.now(),
) {
  const ship = sceneryShips(db).find((one) => one.id === id),
    at = ship && planAt(db, ship.stationId),
    pose = at && ship.poseAt(at.plan, atMs);
  if (!at || !pose) return;
  return {
    systemId: at.host.systemId,
    ...motionInWorld(at.host, { ...pose, vx: 0, vy: 0, omega: 0 }),
  };
}

/** The accepted ships of the world with these among them. */
export function createDeliveryShips(
  store: RemoteShipStore,
  connection: () => DbConnection | null | undefined,
) {
  const listeners = new Set<() => void>();
  let made:
      | { from: RemoteShipSnapshot; key: string; snapshot: RemoteShipSnapshot }
      | undefined,
    known = "";
  const rows = () => {
    const db = connection()?.db;
    return db ? sceneryShips(db) : [];
  };
  const keyOf = (now: readonly SceneryShip[]) =>
    now.map(({ key }) => key).join("|");
  function getSnapshot(): RemoteShipSnapshot {
    const from = store.getSnapshot(),
      now = rows(),
      key = keyOf(now);
    if (!key) return from;
    if (made?.from === from && made.key === key) return made.snapshot;
    // The descriptions stay the same object while only poses change: the scene compares it.
    const shipDescription =
      made?.key === key && made.from.shipDescription === from.shipDescription
        ? made.snapshot.shipDescription
        : [
            ...from.shipDescription,
            ...now.flatMap(({ id, prefab }) => {
              const doc = prefabById(prefab);
              return doc
                ? {
                    shipId: id,
                    publishedExteriorAssetId: prefabExteriorAssetId(doc.id),
                    appearanceRevision: BigInt(doc.revision),
                  }
                : [];
            }),
          ];
    const shipMotion = [
      ...from.shipMotion,
      ...now.map(({ id }) => ({ shipId: id })),
    ];
    made = {
      from,
      key,
      snapshot: { epoch: from.epoch, shipMotion, shipDescription },
    };
    return made.snapshot;
  }
  return {
    store: {
      getSnapshot,
      subscribeTable(table, listener) {
        const stop = store.subscribeTable(table, listener);
        listeners.add(listener);
        return () => {
          stop();
          listeners.delete(listener);
        };
      },
      sampleShip(id, atMs = performance.now(), delayMs) {
        if (!isStationTraffic(id)) return store.sampleShip(id, atMs, delayMs);
        const db = connection()?.db;
        return db && stationTrafficMotion(db, id, atMs);
      },
    } satisfies RemoteShipStore as RemoteShipStore,
    /** Asked for every picture: the engines of these ships beside those of the others. */
    exhaust(others: Exhaust): Exhaust {
      const now = rows(),
        key = keyOf(now);
      if (key !== known) {
        known = key;
        for (const listener of listeners) listener();
      }
      const db = connection()?.db;
      if (!db || !now.length) return others;
      const all = new Map(others);
      for (const row of now) {
        const at = planAt(db, row.stationId),
          thrust = at && row.poseAt(at.plan, performance.now())?.thrust;
        if (thrust)
          all.set(
            row.id,
            new Map(sceneryEngines(row.prefab).map((id) => [id, thrust])),
          );
      }
      return all;
    },
  };
}
type Exhaust = ReadonlyMap<string, ReadonlyMap<string, number>>;

/** Public departure board. Use the same time correction and right of way
 * as the visitor in the dock. A missing visit says nothing about release. */
export function visitorAtDock(db: Db, stationId: string) {
  const time = serverSeconds(db, performance.now()) * 1000;
  const visitor = shuttlesNow(db, time).find(
    (one) => one.stationId === stationId,
  );
  if (!visitor) return;
  const phase = shuttlePhaseAt(visitor, time);
  if (phase) return { stationId, visitId: visitor.visit.id, phase };
}

/** What a station's docks show of its deliveries now. */
export function deliveriesAtDock(db: Db, stationId: string) {
  const cargo: StationCargoRow[] = [],
    ships: {
      berthId: string;
      phase: string;
      collarM: number;
      shiftM: number;
    }[] = [];
  const at = planAt(db, stationId);
  if (!at) return { cargo, ships };
  const now = serverSeconds(db, performance.now());
  for (const one of shuttlesNow(db, now * 1000)) {
    const phase =
        one.stationId === stationId && shuttlePhaseAt(one, now * 1000),
      fit = phase && shuttleFit(at.plan, one.visit);
    if (phase && fit) {
      const { berthId, collarM, shiftM } = fit;
      ships.push({ berthId, phase, collarM, shiftM });
    }
  }
  for (const row of db.visibleDeliveryShips.iter()) {
    if (row.stationId !== stationId) continue;
    const t = now - Number(row.arrivesMicros) / 1e6,
      { berthId, collarM, shiftM } = row;
    const phase = berthId && deliveryShipPhase(t);
    if (phase) ships.push({ berthId, phase, collarM, shiftM });
    const load = cratesOf(row);
    if (!load) continue;
    deliveryCratesAt(at.plan, load, t).forEach(({ slot, beam }, i) =>
      cargo.push({
        containerId: `${row.id}/${i}`,
        bayId: load.bayId,
        sizeClass: load.sizeClass,
        place: beam === undefined ? "landing" : "beam",
        slotX: slot.x,
        slotY: slot.y,
        slotTurns: slot.turns,
        emitterId: slot.emitterId,
        holdX: load.hold?.x ?? 0,
        holdY: load.hold?.y ?? 0,
        holdZ: load.hold?.z ?? 0,
        holdTurn: load.hold?.turn ?? 0,
        doorX: load.door?.[0] ?? 0,
        doorY: load.door?.[1] ?? 0,
        atSeconds: beam ?? 0,
        markSeconds: 0,
        heading: 0,
      }),
    );
  }
  return { cargo, ships };
}
