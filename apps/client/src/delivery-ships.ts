/**
 * The ships that bring goods to a station (#999): one row a visit, and everything that moves is
 * worked out from the time by `@sidereal/sim/station-delivery-ship`. They fly among the ships of
 * other players, but they are scenery: nobody can target or board them.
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
  deliveryShipEngines,
  deliveryShipPose,
} from "@sidereal/sim/station-delivery-ship";
import { motionInWorld } from "@sidereal/sim/station-docking";
import { hostedStation } from "@sidereal/sim/station-structure";

type Db = DbConnection["db"];
type Row = NonNullable<ReturnType<Db["visibleDeliveryShips"]["id"]["find"]>>;
export const DELIVERY_SHIP_ID = "delivery:";

/** Server time (s) for a moment of the page's own clock (ms). The wall clock is put right when a
 * message proves that it is slow. */
function serverSeconds(db: Db, atMs: number) {
  const wall = (Date.now() - performance.now() + atMs) / 1000;
  let sent = -Infinity;
  for (const { sentMicros } of db.visibleDeliveryShips.iter())
    sent = Math.max(sent, Number(sentMicros) / 1e6);
  late = Math.max(late, sent - wall);
  return wall + late;
}
let late = 0;

const planAt = (db: Db, stationId: string) => {
  const host = db.visibleStations.stationId.find(stationId),
    plan = host && hostedStation(host)?.plan;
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
    return db
      ? [...db.visibleDeliveryShips.iter()].filter(({ berthId }) => berthId)
      : [];
  };
  const keyOf = (now: readonly Row[]) =>
    now.map(({ id, arrivesMicros }) => `${id}${arrivesMicros}`).join("|");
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
            ...now.flatMap(({ id, route }) => {
              const doc = prefabById(
                DELIVERY_ROUTES[route as DeliveryRoute].ship,
              );
              return doc
                ? {
                    shipId: DELIVERY_SHIP_ID + id,
                    publishedExteriorAssetId: prefabExteriorAssetId(doc.id),
                    appearanceRevision: BigInt(doc.revision),
                  }
                : [];
            }),
          ];
    const shipMotion = [
      ...from.shipMotion,
      ...now.map(({ id }) => ({
        shipId: DELIVERY_SHIP_ID + id,
        scenery: true,
      })),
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
        if (!id.startsWith(DELIVERY_SHIP_ID))
          return store.sampleShip(id, atMs, delayMs);
        const db = connection()?.db,
          row = db?.visibleDeliveryShips.id.find(
            id.slice(DELIVERY_SHIP_ID.length),
          ),
          at = row && planAt(db!, row.stationId),
          pose = at && poseOf(db!, row, at.plan, atMs);
        return at && pose
          ? motionInWorld(at.host, { ...pose, vx: 0, vy: 0, omega: 0 })
          : undefined;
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
          thrust = at && poseOf(db, row, at.plan, performance.now())?.thrust;
        if (thrust)
          all.set(
            DELIVERY_SHIP_ID + row.id,
            new Map(
              deliveryShipEngines(row.route as DeliveryRoute).map((id) => [
                id,
                thrust,
              ]),
            ),
          );
      }
      return all;
    },
  };
}
type Exhaust = ReadonlyMap<string, ReadonlyMap<string, number>>;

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
  for (const row of db.visibleDeliveryShips.iter()) {
    if (row.stationId !== stationId) continue;
    const t = now - Number(row.arrivesMicros) / 1e6,
      { berthId, collarM, shiftM } = row;
    if (berthId && deliveryShipPose(at.plan, berthId, row, t)?.thrust === 0)
      ships.push({ berthId, phase: "docked", collarM, shiftM });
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
