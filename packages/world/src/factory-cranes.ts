/** The trip is a timed intent. The source remains authoritative until set-down.
 * The transaction rechecks both endpoints and moves only what fits, so even a
 * cancelled trip, a sale or the removal of a machine has no inventory to recover. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import {
  CRANE_LOAD_KG,
  CRANE_POWER_KW,
  type Crane,
} from "@sidereal/content/gantry";
import { FACTORY_GOODS_IDS } from "@sidereal/content/factory-goods";
import { itemKey, stockId } from "@sidereal/content/material-stock";
import { craneRest, craneReaches } from "@sidereal/sim/crane";
import {
  craneBlocked,
  craneNext,
  type CraneRun,
} from "@sidereal/sim/crane-work";
import { cranesOf, machineEnds } from "@sidereal/sim/factory-overhead";
import { recipeOf } from "@sidereal/sim/factory-floor";
import { partRoom } from "@sidereal/sim/factory";
import { orderNeeds } from "@sidereal/sim/factory-orders";
import type { StationPoint } from "@sidereal/content/station-plan";
import type world from "./index";
import { periodStarts } from "./world-clock";
import { transaction } from "./inventory";
import { itemDefinitions } from "./item-definitions";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { gridStorageOf } from "./grid-storage";
import { canAccessShipCargo } from "./cargo-containers";
import { layoutOf } from "./factory-floor-space";
import { shipLinesPowered } from "./factory-power";
import { wakeShipPower } from "./ship-rest";
import {
  itemsIn,
  peopleOnDeck,
  putLoad,
  takeLoad,
  settleLine,
  crateRoom,
} from "./factory-lines";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Row = NonNullable<ReturnType<Db["factoryCrane"]["id"]["find"]>>;
type Line = NonNullable<ReturnType<Db["factoryLine"]["id"]["find"]>>;
const encode = (run: CraneRun) =>
  JSON.stringify(run, (_k, v) => (typeof v === "bigint" ? String(v) : v));
const decode = (row: Row): CraneRun =>
  JSON.parse(row.runJson, (k, v) => (k.endsWith("Micros") ? BigInt(v) : v));
const time = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;

function route(
  ctx: Context,
  line: Line,
  crane: Crane,
  job: Pick<Row, "fromId" | "toId">,
) {
  const grid = gridStorageOf(ctx.db, line.instanceId);
  const at = (id: string): StationPoint | undefined => {
    const box = grid.find(
      (g) => g.crate.deckId === line.deckId && g.crate.id === id,
    )?.container;
    return box ? [box.localX - line.x, box.localY - line.y] : undefined;
  };
  const port = machineEnds(layoutOf(line.layoutJson).layout).find(
    (p) => p.id === job.toId,
  );
  const from = at(job.fromId),
    to = port?.at ?? at(job.toId);
  if (
    job.fromId === job.toId ||
    !from ||
    !to ||
    ![from, to].every((p) => craneReaches(crane, p))
  )
    return;
  return { from, to, port };
}
export function setFactoryCrane(
  ctx: Context,
  args: Pick<
    Row,
    "lineId" | "craneId" | "fromId" | "toId" | "on" | "goods" | "keep"
  > & { expectedRevision: bigint; operationId: string; seenJson: string },
) {
  const { lineId, craneId, fromId, toId, on, goods, keep, seenJson } = args;
  transaction(
    ctx,
    args,
    "set-factory-crane",
    [lineId, craneId, fromId, toId, on, goods, keep, seenJson],
    ({ actor }) => {
      const { db } = ctx,
        line = db.factoryLine.id.find(lineId);
      if (
        !line ||
        line.instanceId !== actor.shipId ||
        !db.constructionInstance.id
          .find(actor.shipId)
          ?.owner.isEqual(ctx.sender) ||
        db.constructionLocation.characterId.find(actor.id)?.deckId !==
          line.deckId ||
        !canAccessShipCargo(ctx, actor.shipId, actor, time(ctx))
      )
        throw new SenderError(
          "Only the owner on this deck may give crane orders.",
        );
      if (line.layoutJson !== seenJson)
        throw new SenderError("The line changed. Look again.");
      const layout = layoutOf(line.layoutJson).layout,
        { bounds: b } = layout;
      const x = actor.localX - line.x,
        y = actor.localY - line.y;
      const crane = cranesOf(layout).find((c) => c.id === craneId);
      if (!crane || x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1)
        throw new SenderError("Go into the room with the crane.");
      const id = lineId + "#" + craneId,
        old = db.factoryCrane.id.find(id);
      if (!on) {
        if (old?.on) {
          const run = decode(old);
          run.pausedMicros ||= time(ctx);
          save(ctx, line, old, {
            on: false,
            active: 0,
            note: "Paused",
            loadW: 0,
            runJson: encode(run),
          });
        }
        return;
      }
      if (goods && !FACTORY_GOODS_IDS.includes(goods))
        throw new SenderError("Choose factory goods.");
      const ends = route(ctx, line, crane, args);
      if (!ends)
        throw new SenderError(
          "Choose separate cargo grid containers or a machine input within reach.",
        );
      if (
        old &&
        !old.on &&
        old.fromId === fromId &&
        old.toId === toId &&
        old.keep === keep &&
        old.goods === goods &&
        decode(old).stage
      ) {
        save(ctx, line, old, {
          on: true,
          active: 1,
          note: "",
          loadW: CRANE_POWER_KW[crane.kind] * 1000,
        });
        return;
      }
      const [restX, restY] = craneRest(crane);
      const runJson = encode({
        stage: "",
        restX,
        restY,
        fromX: ends.from[0],
        fromY: ends.from[1],
        toX: ends.to[0],
        toY: ends.to[1],
        startMicros: 0n,
        pausedMicros: 0n,
      });
      const row = {
        id,
        lineId,
        craneId,
        fromId,
        toId,
        on,
        goods,
        keep,
        runJson,
        active: 1,
        note: "",
        loadW: 0,
      };
      if (old) save(ctx, line, old, row);
      else db.factoryCrane.insert(row);
    },
  );
}
function save(ctx: Context, line: Line, row: Row, change: Partial<Row>) {
  const next = { ...row, ...change };
  ctx.db.factoryCrane.id.update(next);
  if (next.loadW !== row.loadW) wakeShipPower(ctx.db, line.instanceId);
}
function select(ctx: Context, row: Row, crane: Crane) {
  const held = new Map<string, number>();
  for (const item of itemsIn(ctx, row.fromId)) {
    const id = itemKey(item);
    if (
      FACTORY_GOODS_IDS.includes(stockId(id)) &&
      (!row.goods || stockId(id) === row.goods)
    )
      held.set(id, (held.get(id) ?? 0) + (item.quantity ?? 1));
  }
  const defs = itemDefinitions(ctx);
  return [...held]
    .map(([id, count]) => ({
      id,
      n: Math.min(
        count - row.keep,
        Math.floor(
          CRANE_LOAD_KG[crane.kind] / defs.preview(stockId(id)).massKg,
        ),
      ),
    }))
    .filter((l) => l.n > 0);
}
function turn(ctx: Context, row: Row, line: Line, crane: Crane) {
  const run = decode(row),
    now = time(ctx);
  const wait = (note: string, active = 0) =>
    save(ctx, line, row, {
      note,
      active,
      loadW: 0,
      runJson: encode({ ...run, stage: "", pausedMicros: 0n }),
    });
  if (run.stage) {
    const people = peopleOnDeck(ctx, line.instanceId, line.deckId).map(
      ({ x, y }): StationPoint => [x - line.x, y - line.y],
    );
    const note =
      shipLinesPowered(ctx, line.instanceId) !== true
        ? "No power"
        : craneBlocked(crane, run, now, people)
          ? "Someone is under the load"
          : "";
    if (note) {
      if (row.note !== note)
        save(ctx, line, row, {
          note,
          runJson: encode({ ...run, pausedMicros: run.pausedMicros || now }),
        });
      return;
    }
    if (run.pausedMicros) {
      run.startMicros += now - run.pausedMicros;
      run.pausedMicros = 0n;
      save(ctx, line, row, { note: "", runJson: encode(run) });
      return;
    }
    if (now < craneNext(crane, run)) return;
    if (run.stage === "back") {
      run.restX = run.toX;
      run.restY = run.toY;
      run.stage = "";
    }
  }
  const ends = route(ctx, line, crane, row);
  if (
    !ends ||
    ends.from[0] !== run.fromX ||
    ends.from[1] !== run.fromY ||
    ends.to[0] !== run.toX ||
    ends.to[1] !== run.toY
  )
    return wait("The pickup or destination moved. Choose it again.");
  const lots = select(ctx, row, crane);
  if (!lots.length) return wait("Waiting for goods above the amount to keep");
  if (!run.stage) {
    run.stage = "fetch";
    run.startMicros = now;
    return save(ctx, line, row, {
      runJson: encode(run),
      note: "",
      loadW: CRANE_POWER_KW[crane.kind] * 1000,
    });
  }
  if (run.stage === "fetch") {
    run.stage = "carry";
    return save(ctx, line, row, { runJson: encode(run) });
  }
  let delivered = false;
  const port = ends.port;
  if (port) {
    settleLine(ctx, line.id, (floor) => {
      const plant = floor.state.plants[port.lane];
      if (!plant || floor.state.broken?.includes(port.machine.id)) return;
      const inputs = recipeOf(floor.catalog, plant)?.inputs;
      for (const { id, n } of lots) {
        const need = inputs?.[id];
        if (!need) continue;
        const units = Math.min(
          n,
          partRoom(plant, id, need),
          orderNeeds(floor, port.lane, id),
        );
        if (units <= 0) continue;
        const taken = takeLoad(ctx, row.fromId, { id, n: units }).reduce(
          (sum, l) => sum + l.n,
          0,
        );
        plant.input[id] = (plant.input[id] ?? 0) + taken;
        delivered = taken > 0;
        break;
      }
    });
  } else {
    for (const { id, n } of lots) {
      const units = Math.min(n, crateRoom(ctx, row.toId, id));
      if (units <= 0) continue;
      const load = takeLoad(ctx, row.fromId, { id, n: units });
      if (putLoad(ctx, row.toId, load).length)
        throw Error("Crane destination capacity changed");
      delivered = load.length > 0;
      break;
    }
  }
  if (!delivered)
    return wait(
      port ? "Input full or waiting for a matching order" : "Destination full",
    );
  markShipFlightDirty(ctx, line.instanceId);
  run.stage = "back";
  save(ctx, line, row, { runJson: encode(run) });
}
export function stepFactoryCranes(ctx: Context, previous: bigint | undefined) {
  if (!ctx.db.factoryCrane || !periodStarts(previous, time(ctx), 250000n))
    return;
  for (const row of [...ctx.db.factoryCrane.by_active.filter(1)]) {
    const line = ctx.db.factoryLine.id.find(row.lineId);
    const crane =
      line &&
      cranesOf(layoutOf(line.layoutJson).layout).find(
        (c) => c.id === row.craneId,
      );
    if (line && crane) turn(ctx, row, line, crane);
  }
}
