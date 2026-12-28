/** A room subscription carries only what everyone in it may see: where people
 * stand, their looks, last actions and effects, and the guards. Until it has applied, the
 * ordinary views carry the same rows. The
 * server revokes the old pass atomically, so there is no grace period here. */
import type { DbConnection } from "./generated";
import type {
  CrewPresentation,
  InteriorCrew,
  VisibleActiveEffect,
  VisibleDrone,
  CombatActionStatus,
} from "./generated/types";
import type { createConnectionResources } from "./connection-resources";
import { JoinedRows, type Context, type Source } from "./ship-sight";

type Connection = Pick<DbConnection, "db" | "subscriptionBuilder" | "reducers">;
type Resources = ReturnType<typeof createConnectionResources>;
const LISTS = [
  "room_crew",
  "room_looks",
  "room_actions",
  "room_effects",
  "room_drones",
];
const installed = new WeakMap<object, ReturnType<typeof install>>();
export function crewSight(connection: Connection) {
  if (!connection.db.ownCrewPass) return;
  let sight = installed.get(connection);
  if (!sight) installed.set(connection, (sight = install(connection)));
  return sight;
}

/** Shared lists bring rows for several readers. What the server says to this player alone comes first. */
function join<R>(
  personal: Source<R>,
  shared: Source<R>,
  keyOf: (row: R) => string,
  /** `latest`: the row that came last, for what moves. `own`: always the personal one. */
  first: "latest" | "own",
  hidden: (row: R) => boolean = () => false,
) {
  let disposed = false;
  const settle = (id: string, ctx: Context) => {
    if (disposed) return;
    const row = rows.best(id);
    if (row && !hidden(row)) rows.show(id, row, ctx);
    else rows.hide(id, ctx);
  };
  // SDK argument views remove and add a changed row in the same transaction.
  const rows = new JoinedRows<R>(
    keyOf,
    first === "latest" ? undefined : () => false,
    () => true,
    settle,
    (id, ctx) => queueMicrotask(() => settle(id, ctx)),
  );
  const remove = rows.listen(personal, shared);
  return {
    rows,
    stop() {
      disposed = true;
      for (const stop of remove) stop();
    },
  };
}

function install(connection: Connection) {
  const { db } = connection,
    { ownCrewPass } = db,
    byPerson = (row: { characterId: string }) => row.characterId;
  // A shared list also names the reader. Their own look has other sources.
  const isOwn = (row: { characterId: string }) =>
    [...db.ownCharacters.iter()].some(({ id }) => id === row.characterId);
  const crew = join<InteriorCrew>(
      db.currentInteriorCrew,
      db.roomCrew,
      byPerson,
      "latest",
    ),
    looks = join<CrewPresentation>(
      db.visibleCrewPresentation,
      db.roomLooks,
      byPerson,
      "latest",
      isOwn,
    ),
    actions = join<CombatActionStatus>(
      db.visibleCombatActions,
      db.roomActions,
      byPerson,
      "latest",
    ),
    effects = join<VisibleActiveEffect>(
      db.visibleActiveEffects,
      db.roomEffects,
      (row) => row.id,
      "own",
    ),
    // One with a warning to the player comes to them alone.
    drones = join<VisibleDrone>(
      db.visibleDrones,
      db.roomDrones,
      (row) => row.id,
      "own",
    ),
    joined = [crew, looks, actions, effects, drones];
  const table = <R>({ rows }: { rows: JoinedRows<R> }, key: string) => ({
    enumerable: true,
    value: {
      ...rows.table,
      [key]: { find: (id: string) => rows.shown.get(id) ?? null },
    },
  });
  (connection as { db: unknown }).db = Object.create(null, {
    ...Object.getOwnPropertyDescriptors(db),
    currentInteriorCrew: table(crew, "characterId"),
    visibleCrewPresentation: table(looks, "characterId"),
    visibleCombatActions: table(actions, "characterId"),
    visibleActiveEffects: table(effects, "id"),
    visibleDrones: table(drones, "id"),
  } as PropertyDescriptorMap);
  let disposed = false,
    started = false;

  let ready = false;
  return {
    get ready() {
      return ready;
    },
    start(resources: Resources) {
      if (started || disposed) return;
      started = true;
      let active = "",
        retry: ReturnType<typeof setTimeout> | undefined;
      const reset = () => {
        ready = false;
        active = "";
        resources.remove("crew-room");
        void connection.reducers.sayCrewReady({ pass: "" }).catch(() => {});
      };
      function sync() {
        if (disposed) return;
        const pass = [...ownCrewPass.iter()][0]?.pass ?? "";
        if (active === pass) return;
        if (active) reset();
        if (!pass) return;
        active = pass;
        const failed = () => {
          if (disposed || active !== pass) return;
          reset();
          clearTimeout(retry);
          retry = setTimeout(sync, 2000);
        };
        const handle = connection
          .subscriptionBuilder()
          .onApplied(() =>
            queueMicrotask(() => {
              if (!resources.applied(handle) || active !== pass || disposed)
                return;
              void connection.reducers
                .sayCrewReady({ pass: "all " + pass })
                .then(() => {
                  if (!disposed && active === pass) ready = true;
                }, failed);
            }),
          )
          .onError(() => queueMicrotask(failed))
          .subscribe(
            LISTS.map(
              (list) =>
                `SELECT * FROM ${list}('${pass.replaceAll("'", "''")}')`,
            ),
          );
        resources.retain("crew-room", handle);
      }
      const changed = () => queueMicrotask(sync);
      ownCrewPass.onInsert(changed);
      ownCrewPass.onDelete(changed);
      resources.listen(() => {
        disposed = true;
        clearTimeout(retry);
        ownCrewPass.removeOnInsert(changed);
        ownCrewPass.removeOnDelete(changed);
        for (const { stop } of joined) stop();
      });
      // Older servers may reject this one subscription. Their crew stays complete.
      const passes = connection
        .subscriptionBuilder()
        .onApplied(() =>
          queueMicrotask(() => {
            if (resources.applied(passes)) sync();
          }),
        )
        .onError(() => {})
        .subscribe("SELECT * FROM own_crew_pass");
      resources.retain("crew-passes", passes);
    },
  };
}
