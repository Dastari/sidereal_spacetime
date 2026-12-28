import {
  stationCoreWindow,
  type CoreSite,
  type OwnStationOrder,
} from "@sidereal/canvas-ui/shop-own-station";
import { gameAudio } from "./game-audio";
import { createOperationId } from "./operation-id";
/**
 * "Your station": where it stands, and whom its owner lets in. A guest may come in; who may also use
 * the storages and machines is a second choice. The server checks every change again.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import { sharedCatalog } from "@sidereal/content/manufacturing";
import { OWN_STATION } from "@sidereal/content/own-station";
import type { DbConnection } from "@sidereal/net";

type Db = DbConnection["db"];
export const ownStationHere = (db: Pick<Db, "visibleOwnStations">) =>
  [...db.visibleOwnStations.iter()].find(({ mine }) => mine);
/** Somebody who stands near, so that nobody has to spell a name. */
function peopleNear(db: Db) {
  const self = new Set([...db.ownCharacters.iter()].map(({ name }) => name));
  return [
    ...new Set(
      [...db.currentInteriorCrew.iter(), ...db.visibleEvaBodies.iter()].map(
        ({ name }) => name,
      ),
    ),
  ].filter((name) => name && !self.has(name));
}
const reason = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, "");

/** The same recipe that the heavy fabricator reads, including developer settings. */
export function coreInstructions(): ServiceRow[] {
  const products = sharedCatalog();
  const recipe = products.get("item:station-core")?.recipe;
  return [
    {
      kind: "text",
      text: "Build a station core in a heavy fabricator. Save these materials for one core.",
    },
    ...Object.entries(recipe?.inputs ?? {}).map(([id, n]) => ({
      kind: "text" as const,
      text: `${products.get(id)?.name ?? id} × ${n.toLocaleString("en-AU")}`,
    })),
    {
      kind: "text",
      text: "Collect the finished core from Output. Load it into a crate on the cargo grid. At the helm, open Menu and choose Place station core.",
      tone: "muted",
    },
  ];
}

export function openOwnStationService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  build?: () => Promise<void>,
) {
  const { db } = connection;
  const ready = [...db.ownStationOffers.iter()].find((row) => !row.ownId);
  if (ready) {
    gameAudio.prepare("core-deploy");
    gameAudio.play("hologram-open", 0.44);
    let pending = false,
      error = "",
      disposed = false;
    const place = async (order: OwnStationOrder) => {
      if (pending || disposed) return;
      pending = true;
      error = "";
      invalidate();
      try {
        await connection.reducers.placeStationCore({
          ...order,
          shipId: ready.stationId,
          systemId: ready.systemId,
          operationId: createOperationId(),
        });
        if (!disposed) {
          gameAudio.play("core-deploy", 0.52);
          close();
        }
      } catch (e) {
        error = reason(e);
      } finally {
        pending = false;
        if (!disposed) invalidate();
      }
    };
    const display = stationCoreWindow(
      () => {
        const current = db.ownStationOffers.stationId.find(ready.stationId);
        const valid =
          current && current.systemId === ready.systemId && !current.ownId;
        const site = valid ? current : ready;
        return {
          ship: { x: site.x, y: site.y, name: "your ship" },
          blocks: JSON.parse(site.blocksJson) as CoreSite["blocks"],
          pending,
          error: valid
            ? error
            : "Return to the helm with a core on the cargo grid",
          block: valid ? undefined : "No core at this helm",
        };
      },
      { close, place: (order) => void place(order) },
    );
    return {
      display,
      dispose() {
        disposed = true;
      },
    };
  }
  let stationName = ownStationHere(db)?.name ?? "";
  async function rename(shipId: string) {
    const ship = db.ownShips.id.find(shipId);
    if (!ship || pending || disposed) return;
    pending = true;
    error = "";
    invalidate();
    try {
      await connection.reducers.renameShip({
        shipId,
        name: stationName.trim(),
        expectedRevision: ship.revision,
        operationId: createOperationId(),
      });
    } catch (e) {
      error = reason(e);
    } finally {
      pending = false;
      if (!disposed) invalidate();
    }
  }
  let name = "",
    pending = false,
    disposed = false,
    error = "",
    /** The guest whose pass is about to be taken back. */
    ending = "";
  const guests = () =>
    [...db.ownStationGuests.iter()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  async function set(
    guest: string,
    change: { allow: boolean; uses: boolean },
    done?: () => void,
  ) {
    if (pending || disposed || !connection.isActive) return;
    pending = true;
    error = ending = "";
    invalidate();
    try {
      await connection.reducers.setStationGuest({ name: guest, ...change });
      done?.();
    } catch (e) {
      error = reason(e);
    } finally {
      pending = false;
      if (!disposed) invalidate();
    }
  }
  async function openStationBuilder() {
    if (!build || pending || disposed) return;
    pending = true;
    error = "";
    invalidate();
    try {
      // The builder closes the service only once the server has accepted the request.
      await build();
    } catch (e) {
      error = reason(e);
    } finally {
      pending = false;
      if (!disposed) invalidate();
    }
  }
  function rows(): ServiceRow[] {
    const own = ownStationHere(db);
    if (!own) return coreInstructions();
    const aboard = [...db.ownCharacters.iter()].some(
      (c) => c.shipId === own.shipId,
    );
    const list = guests(),
      full = list.length >= OWN_STATION.guests,
      known = new Set(list.map((g) => g.name)),
      near = peopleNear(db)
        .filter((n) => !known.has(n))
        .slice(0, 4),
      wanted = name.trim();
    return [
      {
        kind: "button",
        id: "station-build",
        text: "Build on this station",
        pending,
        disabled: !build || !aboard,
        run: () => void openStationBuilder(),
      },
      {
        kind: "text",
        tone: "normal",
        text: aboard
          ? "Add hull tiles, then place a room. Use a cargo hold for machines. Build by hand while aboard, or fit a powered drone bay."
          : "At the helm, select this station within 3 km. Once the core unfolds, choose Dock for me. Leave the helm and walk through the airlock.",
      },
      {
        kind: "text",
        text: "Bring materials on your cargo grid. Building uses crates on this station and on your ships docked here. Learn finishes at a research desk under Parts and patterns.",
      },
      {
        kind: "text",
        tone: "normal",
        text: "Nobody but you comes in without a pass. A guest can dock, walk in and leave again whenever they like.",
      },
      ...(error
        ? [{ kind: "text" as const, tone: "error" as const, text: error }]
        : []),
      {
        kind: "input",
        id: "station-rename",
        label: "Station name",
        value: stationName,
        max: 16,
        change: (value) => {
          stationName = value;
          invalidate();
        },
      },
      {
        kind: "button",
        id: "station-rename-save",
        text: "Rename station",
        pending,
        disabled:
          !db.ownShips.id.find(own.shipId) ||
          stationName.trim() === own.name ||
          stationName.trim().length < 2,
        run: () => void rename(own.shipId),
      },
      {
        ...{ kind: "heading", text: "Guests", icon: "users" },
        trailing: `${list.length} of ${OWN_STATION.guests}`,
      },
      ...(list.length
        ? []
        : [{ kind: "text" as const, text: "You have let nobody in yet." }]),
      ...(list.length
        ? [
            {
              kind: "text" as const,
              text: "Switched on, a guest also takes and stores goods, loads and collects at small machines, and installs new ones. Only you give machines their orders.",
            },
          ]
        : []),
      ...list.flatMap((guest): ServiceRow[] => [
        {
          ...{ kind: "switch", id: `station-uses-${guest.characterId}` },
          label: guest.name,
          description: guest.uses
            ? "Uses your storages and machines"
            : "Walks in and out, nothing more",
          on: guest.uses,
          disabled: pending,
          change: (uses: boolean) =>
            void set(guest.name, { allow: true, uses }),
        },
        ending === guest.characterId
          ? {
              ...{ kind: "button", id: `station-end-${guest.characterId}` },
              ...{
                text: `Yes, ${guest.name} stays out`,
                danger: true,
                pending,
              },
              run: () => void set(guest.name, { allow: false, uses: false }),
            }
          : {
              ...{ kind: "button", id: `station-out-${guest.characterId}` },
              text: "Take the pass back",
              run: () => {
                ending = guest.characterId;
                invalidate();
              },
            },
      ]),
      { kind: "heading", text: "Let somebody in", icon: "door-open" },
      {
        ...{ kind: "input", id: "station-guest-name", label: "Their name" },
        ...{ value: name, max: 40 },
        change: (value: string) => {
          name = value;
          error = "";
          invalidate();
        },
      },
      {
        ...{
          kind: "button",
          id: "station-guest-add",
          text: "Give them a pass",
        },
        ...{ primary: true, pending, disabled: !wanted || full },
        reason: full
          ? `${OWN_STATION.guests} guests are the most`
          : "Write their name first",
        run: () =>
          void set(wanted, { allow: true, uses: false }, () => (name = "")),
      },
      ...near.map((who): ServiceRow => ({
        ...{ kind: "button", id: `station-near-${who}`, beside: true },
        ...{ text: `Pass for ${who}`, pending, disabled: full },
        run: () => void set(who, { allow: true, uses: false }),
      })),
    ];
  }
  const display = createServiceWindow(() => {
    const own = ownStationHere(db);
    return {
      title: own ? nameText(own.name) : "How to build a station",
      ...{ icon: "home", rows: rows(), pending },
    };
  }, close);
  return {
    display,
    dispose() {
      disposed = true;
    },
  };
}
