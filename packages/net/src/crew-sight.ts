/** A room subscription carries only positions that everyone in it may see.
 * Until it has applied, the ordinary crew view carries the same rows. The
 * server revokes the old pass atomically, so there is no grace period here. */
import type { DbConnection } from "./generated";
import type { InteriorCrew } from "./generated/types";
import type { createConnectionResources } from "./connection-resources";
import { JoinedRows } from "./ship-sight";

type Connection = Pick<DbConnection, "db" | "subscriptionBuilder" | "reducers">;
type Resources = ReturnType<typeof createConnectionResources>;
const installed = new WeakMap<object, ReturnType<typeof install>>();
export function crewSight(connection: Connection) {
  if (!connection.db.ownCrewPass) return;
  let sight = installed.get(connection);
  if (!sight) installed.set(connection, (sight = install(connection)));
  return sight;
}

function install(connection: Connection) {
  const { currentInteriorCrew, roomCrew, ownCrewPass } = connection.db;
  type Context = Parameters<
    Parameters<typeof currentInteriorCrew.onInsert>[0]
  >[0];
  let disposed = false,
    started = false;
  const settle = (id: string, ctx: Context) => {
    if (disposed) return;
    const row = rows.best(id);
    if (row) rows.show(id, row, ctx);
    else rows.hide(id, ctx);
  };
  // SDK argument views remove and add a moving row in the same transaction.
  const rows = new JoinedRows<InteriorCrew>(
    (row) => row.characterId,
    undefined,
    () => true,
    settle,
    (id, ctx) => queueMicrotask(() => settle(id, ctx)),
  );
  const remove = rows.listen(currentInteriorCrew, roomCrew);
  const properties = Object.getOwnPropertyDescriptors(connection.db) as Record<
    string,
    PropertyDescriptor
  >;
  properties.currentInteriorCrew = {
    enumerable: true,
    value: {
      ...rows.table,
      characterId: { find: (id: string) => rows.shown.get(id) ?? null },
    },
  };
  (connection as { db: unknown }).db = Object.create(null, properties);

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
              void connection.reducers.sayCrewReady({ pass }).then(() => {
                if (!disposed && active === pass) ready = true;
              }, failed);
            }),
          )
          .onError(() => queueMicrotask(failed))
          .subscribe(
            "SELECT * FROM room_crew('" + pass.replaceAll("'", "''") + "')",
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
        for (const stop of remove) stop();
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
