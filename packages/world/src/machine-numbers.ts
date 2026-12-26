/**
 * The numbers of the factory machines on the server (#876). A published definition of a machine counts
 * for every one that stands, at once. `readMachineNumbers` runs before every reducer (with the prices,
 * `developer-economy.ts`): it compares one short key and reads the definitions only when it moved.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import {
  FACILITY_IDS,
  setMachineNumbers,
  type MachineNumbers,
} from "@sidereal/content/machine-numbers";
import type { Facility } from "@sidereal/content/industry-core";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Tables = ViewCtx<InferSchema<typeof world>>["db"];
type Db = Partial<
  Pick<Tables, "economyState" | "contentDefinitionHead" | "contentDefinition">
>;
/** The row of `economy_state` that names the state of the machines; 0 names the one of the prices. */
const MACHINES = 1;
let loaded = "";

export function readMachineNumbers(db: Db) {
  const key = db.economyState?.id.find(MACHINES)?.key ?? "";
  if (key === loaded) return;
  const published: Partial<Record<Facility, MachineNumbers>> = {};
  if (key)
    for (const id of FACILITY_IDS) {
      const head = db.contentDefinitionHead!.definitionKey.find(
          `facility:${id}`,
        ),
        row =
          head &&
          db.contentDefinition!.definitionRef.find(
            `facility:${id}@${head.currentRevision}`,
          );
      if (row) published[id] = JSON.parse(row.payloadJson) as MachineNumbers;
    }
  setMachineNumbers(published);
  loaded = key;
}
/** After a definition of a machine was published or retired. */
export function machineNumbersChanged(ctx: Context, operationId: string) {
  const { economyState } = ctx.db,
    changedMicros = ctx.timestamp.microsSinceUnixEpoch,
    state = {
      ...{ id: MACHINES, key: `${operationId}@${changedMicros}` },
      changedMicros,
    };
  if (economyState.id.find(MACHINES)) economyState.id.update(state);
  else economyState.insert(state);
  readMachineNumbers(ctx.db);
}
/** The lines in which such a machine stands. */
export const linesWith = (ctx: Context, facility: string) =>
  [...ctx.db.factoryLine.iter()].filter((line) =>
    line.layoutJson.includes(`"facility":"${facility}"`),
  );
