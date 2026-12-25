/** One player at the helm of their own ship, far from the berths, on the real module. */
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";

export function pilotedShip(
  subject: string,
  pin = FED_WREN_PIN,
  /** Its own for each ship of a file: the server keeps what it knows of a ship by its ID. */
  rngSeed?: number,
) {
  const w = createWorldTestContext({ rngSeed }),
    { db } = w.harness;
  type Tx = Parameters<Parameters<typeof w.harness.withReducerTx>[1]>[0];
  w.configureStarterPrefab(pin);
  const pilot = w.connectDevPlayer(subject),
    { characterId, shipId } = w.enterPlayer(pilot, "Pilot");
  // The test database hides an error thrown while it is in use; keep the real one.
  const run = (auth: TestSession["auth"], act: (ctx: Tx) => void) => {
    let reason: unknown;
    try {
      w.harness.withReducerTx(auth, (ctx) => {
        try {
          act(ctx);
        } catch (error) {
          reason = error;
          throw error;
        }
      });
    } catch (error) {
      throw reason ?? error;
    }
  };
  const operator = (act: (ctx: Tx) => void) => run(w.operatorAuth, act);
  let sequence = 0n,
    helms = 0;
  const helm = (sit: boolean) => {
    const seat = (
      worldModule.ownAuthoredFlights as unknown as (
        ctx: object,
      ) => { stationId: string; stationRevision: bigint }[]
    )(w.harness.viewContext(pilot.auth))[0]!;
    run(pilot.auth, (ctx) =>
      (sit ? worldModule.enterAuthoredPilot : worldModule.leaveAuthoredPilot)(
        ctx,
        {
          stationId: seat.stationId,
          expectedStationRevision: seat.stationRevision,
          operationId: `${subject}-helm-${++helms}`,
        },
      ),
    );
  };
  const motion = () => shipMotionOf<ShipMotionRow>(db, shipId)!;
  const move = (change: Partial<ShipMotionRow>) =>
    operator((ctx) => {
      const at = { ...shipMotionOf<ShipMotionRow>(ctx.db, shipId)!, ...change },
        { cellX, cellY } = spatialCell(at);
      saveShipMotion(ctx.db, {
        ...at,
        cellX: BigInt(cellX),
        cellY: BigInt(cellY),
      });
    });
  run(pilot.auth, (ctx) => worldModule.claimInputControl(ctx, {}));
  w.stepWorldTicks(2);
  move({ x: motion().x + 3_000, y: motion().y + 3_000 });
  const { doc, catalog } = shipPrefabBinding(db, shipId)!;
  const [localX, localY] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  operator((ctx) =>
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(characterId)!,
      ...{ localX, localY },
    }),
  );
  w.stepWorldTicks(2);
  helm(true);
  w.stepWorldTicks(4);
  return {
    ...w,
    db,
    pilot,
    characterId,
    shipId,
    run,
    operator,
    helm,
    motion,
    move,
    next: () => ++sequence,
    intent: (throttle: number, turn = 0, sprint = false) =>
      run(pilot.auth, (ctx) =>
        worldModule.setIntent(ctx, {
          sequence: ++sequence,
          ...{ throttle, turn, dx: 0, dy: 0, sprint },
        }),
      ),
  };
}
