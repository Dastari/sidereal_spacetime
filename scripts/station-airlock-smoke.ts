/**
 * Out of a station and in again without a ship at a collar (#490, #772), over real websockets: an
 * operator puts a character in a room of Keystone while their ship is moored outside; the character
 * walks into the chamber of the south airlock in the suit from their own locker, the airlock runs,
 * they float out where they stood, and come back in the same way.
 */
import assert from "node:assert/strict";
import { KEYSTONE_PLAN as plan } from "../packages/content/src/station-plan";
import { tables } from "../packages/net/src/generated";
import {
  STATION_AIRLOCK,
  hatchFromOutside,
  hatchOffsets,
  stationAirlocks,
  stationChamber,
} from "../packages/sim/src/station-airlock";
import { rotate } from "../packages/sim/src/eva";
import { EVA_SUIT } from "../packages/sim/src/eva-suit";
import {
  berthFrame,
  worldToStation,
} from "../packages/sim/src/station-docking";
import { prefabCargoSockets } from "../packages/sim/src/prefab-cargo-sockets";
import {
  STARTER_CATALOG,
  STARTER_PREFAB,
  STARTER_SUIT_LOCKER,
  walkStarterTo,
} from "./native-starter-smoke";
import { patient } from "./station-dock-smoke";
import {
  leaveStationCleanly,
  placeKeystone,
  shuttleHome,
  stationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
/** Speed on the way out and back, well below what the hatch takes. */
const MAX_FLOAT_MS = 2;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function stationAirlockSmoke(
  client: Client,
  shortWait: Wait,
  operator: (reducer: string, ...args: string[]) => void,
) {
  const wait = patient(shortWait),
    p = await stationPlayer(client, wait, "Airlock One"),
    { c } = p,
    stationId = "keystone-test";
  try {
    let applied = false;
    c.subscriptionBuilder()
      .onApplied(() => (applied = true))
      .subscribe([
        tables.ownEvaBody,
        tables.visibleStationHatches,
        tables.ownInventoryItems,
        tables.ownInventoryState,
        tables.ownReachableCargoContainers,
        tables.ownReachableCargoItems,
      ]);
    await wait(() => applied, "suit rows");
    const shipId = p.actor().shipId,
      mooring = plan.outside!.find(({ kind }) => kind === "mooring")!,
      lock = stationAirlocks(plan).find(({ id }) => id === mooring.airlock)!;
    const motion = c.db.visibleShipMotion.shipId.find(shipId)!;
    placeKeystone(
      operator,
      motion,
      motion.systemId,
      [p.actor().id],
      undefined,
      { at: mooring.at, heading: 0 },
    );
    await wait(
      () => !!c.db.visibleStations.stationId.find(stationId),
      "the station is known",
    );
    const host = c.db.visibleStations.stationId.find(stationId)!;

    let serial = 0;
    const put = (roomId: string, op = `put-${Date.now()}-${++serial}`) =>
      operator(
        "operator_place_character",
        ...[op, p.actor().id, stationId, roomId].map((v) => JSON.stringify(v)),
      );
    const aboard = () =>
      p.actor().shipId === stationId && c.db.ownStationVisit.count() === 1n;
    const home = () => shuttleHome(operator, p, wait, shipId);
    const frame = berthFrame(plan, lock),
      { endM } = stationChamber(lock.kind),
      inFront: [number, number] = [
        lock.at[0] - frame.out[0] * 2,
        lock.at[1] - frame.out[1] * 2,
      ],
      phase = () =>
        c.db.visibleStationHatches.key.find(`${stationId}/${lock.id}`)?.phase;
    /** From where the operator put them to the hatch. */
    const toHatch = () =>
      p.walkTo([
        [p.at()[0], inFront[1] + 2],
        [inFront[0], inFront[1] + 2],
        [...inFront],
      ]);

    const toHatchFromChamber = () => p.walkTo([[...inFront]]);

    // Without a suit the airlock stays shut.
    put(lock.room);
    await wait(aboard, "put on Freight Street");
    assert.equal([...c.db.ownStationVisit.iter()][0]!.returnShipId, shipId);
    await toHatch();
    await assert.rejects(
      c.reducers.useStationAirlock({ stationId }),
      /space suit/,
    );
    assert.equal(p.actor().shipId, stationId, "still inside");
    await home();

    // The suit from the locker of their own ship.
    const socket = prefabCargoSockets(STARTER_PREFAB, 0, STARTER_CATALOG).find(
      ({ key }) => key === STARTER_SUIT_LOCKER,
    )!;
    await walkStarterTo(c, socket.approachesM[0]!);
    const suitParts = () =>
      [...c.db.ownReachableCargoItems.iter()].filter(({ definitionId }) =>
        definitionId.startsWith("wardrobe-suit-"),
      );
    await wait(() => suitParts().length > 0, "the suit locker is in reach");
    const ids = suitParts().map(({ id }) => id);
    for (const itemId of ids) {
      const part = c.db.ownReachableCargoItems.id.find(itemId)!;
      await c.reducers.equipScopedCargoItem({
        operationId: crypto.randomUUID(),
        itemId,
        expectedItemRevision: part.revision,
        sourceContainerId: part.containerId,
        expectedSourceRevision: c.db.ownReachableCargoContainers.id.find(
          part.containerId,
        )!.revision,
        expectedCharacterRevision: [...c.db.ownInventoryState.iter()][0]!
          .revision,
      });
      await wait(
        () => !!c.db.ownInventoryItems.id.find(itemId)?.equipmentSlot,
        part.definitionId + " is on",
      );
    }

    // Out, away from the wall, and in again.
    put(lock.room);
    await wait(aboard, "on Freight Street in the suit");
    await toHatch();
    await wait(() => phase() === "open", "the inner door opens for a suit");
    await p.walkTo([
      [
        lock.at[0] + frame.out[0] * (endM - 0.9),
        lock.at[1] + frame.out[1] * (endM - 0.9),
      ],
    ]);
    const inside = hatchOffsets(frame, p.at());
    assert(inside.out > 1.5, "in the chamber on their own feet");
    await c.reducers.useStationAirlock({ stationId });
    const body = () => [...c.db.ownEvaBody.iter()][0];
    const at = () => worldToStation(host, [body()!.x, body()!.y]);
    const outM = () => hatchOffsets(frame, at()).out;
    await wait(() => phase() === "venting", "the air goes");
    assert.equal(body(), undefined, "not outside yet");
    let first: ReturnType<typeof hatchOffsets> | undefined;
    c.db.ownEvaBody.onInsert((_, row) => {
      first ??= hatchOffsets(frame, worldToStation(host, [row.x, row.y]));
    });
    await wait(() => !!body(), "floating free");
    assert(
      Math.hypot(first!.out - inside.out, first!.side - inside.side) < 0.7,
      `they float where they stood: ${JSON.stringify([inside, first])}`,
    );
    await wait(
      () => outM() > endM + 0.7 && phase() !== "space",
      "outside, with the outer door shut again",
    );
    assert.equal(c.db.ownStationVisit.count(), 0n);
    assert.equal(p.actor().shipId, shipId, "their ship is their home again");
    assert.throws(() => put(lock.room), "nobody is taken out of space");
    /** Float to a place this far out from the middle of the hatch. The suit keeps
     * the speed one asks for: slow enough that late news never carries it past, and
     * the way is looked up afresh each time, so a drift to the side is put right.
     * Like in the game, a person near a ship steers in the directions of that ship. */
    const floatTo = async (outM: number, done: () => boolean, what: string) => {
      const goal = [0, 1].map((k) => lock.at[k]! + frame.out[k]! * outM);
      for (const end = Date.now() + 120_000; !done();) {
        assert(Date.now() < end, `${what}: at ${at()}`);
        const [dx, dy] = [goal[0]! - at()[0], goal[1]! - at()[1]],
          far = Math.max(1e-3, Math.hypot(dx, dy)),
          share = Math.min(MAX_FLOAT_MS, far * 0.8) / EVA_SUIT.holdSpeed / far,
          { phase, heading, localHeading } = body()!;
        await p.push(
          ...rotate(
            [dx * share, dy * share],
            phase === "local" ? localHeading - heading : 0,
          ),
        );
        await sleep(60);
      }
      await p.push(0, 0);
    };
    await floatTo(
      endM + STATION_AIRLOCK.outsideM + 5,
      () => outM() > endM + STATION_AIRLOCK.outsideM + 3,
      "going away",
    );
    await assert.rejects(
      c.reducers.useStationAirlock({ stationId }),
      /airlock first|Slow down/,
    );
    const farM = outM();
    await floatTo(
      endM + 1.5,
      () => !!hatchFromOutside(plan, host, body()!),
      "back",
    );
    await wait(
      () => Math.hypot(body()!.vx, body()!.vy) < STATION_AIRLOCK.maxSpeedMs,
      "slow enough",
    );
    await c.reducers.useStationAirlock({ stationId });
    await wait(() => aboard() && !body(), "inside again");
    assert.equal([...c.db.ownStationVisit.iter()][0]!.returnShipId, shipId);
    const back = hatchOffsets(frame, p.at());
    assert(back.out > 0.6 && back.out < endM, "in the chamber");
    await wait(() => phase() === "open", "the inner door opens");
    await toHatchFromChamber();
    await home();
    return {
      airlock: lock.id,
      floatedToM: +farM.toFixed(1),
      suitParts: ids.length,
    };
  } finally {
    await leaveStationCleanly(operator, p, wait);
    c.disconnect();
  }
}
