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
import { STAR_SYSTEMS } from "@sidereal/content/star-systems";
import { drawInventoryIcon } from "@sidereal/canvas-ui/inventory";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { tables, type DbConnection } from "@sidereal/net";

import {
  LINE_DESIGNS,
  type LineDesign,
} from "@sidereal/sim/factory-line-designs";
import { activeCharacter } from "./character-roster";
import { planOf } from "./station-plan";

type Db = DbConnection["db"];
export const ownStationsHere = (db: Pick<Db, "visibleOwnStations">) =>
  [...db.visibleOwnStations.iter()]
    .filter(({ mine }) => mine)
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.shipId.localeCompare(b.shipId),
    );
export const ownStationHere = (
  db: Pick<Db, "visibleOwnStations">,
  shipId?: string,
) => {
  const all = ownStationsHere(db);
  return shipId ? all.find((s) => s.shipId === shipId) : all[0];
};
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

type Position = { x: number; y: number; systemId: string };
type WorkshopHost = Position & {
  name: string;
  planId: string;
  planRevision: number;
};

/** Only public machines on the pilot's current chart can supply directions. */
export function coreWorkshop(
  ship: Position | null | undefined,
  visible: Iterable<WorkshopHost>,
  designs: readonly LineDesign[] = LINE_DESIGNS,
) {
  if (!ship) return;
  const facility = sharedCatalog().get("item:station-core")?.recipe?.facility;
  if (!facility) return;
  let distance = Infinity,
    nearest: string | undefined;
  for (const host of visible) {
    if (host.systemId !== ship.systemId) continue;
    const range = Math.hypot(host.x - ship.x, host.y - ship.y);
    if (range >= distance) continue;
    for (const { place, layout, public: open } of designs) {
      if (
        !open ||
        !("planId" in place) ||
        place.planId !== host.planId ||
        !layout.machines.some((machine) => machine.facility === facility)
      )
        continue;
      const room = planOf(host)?.rooms.find((r) => r.id === place.room);
      if (!room || room.secret || room.access !== "public") continue;
      nearest = `${host.name}, ${room.name}, deck ${room.deck}`;
      distance = range;
      break;
    }
  }
  return nearest;
}

/** The build view also covers factory stores. Only count the ship's own cargo crates. */
export function coreStock(
  shipId: string,
  crates: Iterable<{ id: string; shipId: string; sealed: boolean }>,
  stores: Iterable<{ containerId: string; goodsJson: string }>,
) {
  const ids = new Set(
    [...crates]
      .filter((c) => c.shipId === shipId && !c.sealed)
      .map((c) => c.id),
  );
  const stock: Record<string, number> = {};
  for (const store of stores)
    if (ids.has(store.containerId)) {
      for (const [id, count] of Object.entries(
        JSON.parse(store.goodsJson) as Record<string, number>,
      ))
        stock[id] = (stock[id] ?? 0) + count;
    }
  return stock;
}

/** The same recipe that the heavy fabricator reads, including developer settings. */
export function coreInstructions(
  workshop?: string,
  stock?: Record<string, number>,
): ServiceRow[] {
  const products = sharedCatalog();
  const recipe = products.get("item:station-core")?.recipe;
  return [
    { kind: "heading", text: "Cargo grid on this deck", icon: "cargo" },
    {
      kind: "text",
      text: workshop
        ? `Heavy fabricator · ${workshop}`
        : "Made at a heavy fabricator.",
    },
    ...Object.entries(recipe?.inputs ?? {}).map(([id, n]): ServiceRow => {
      const held = stock?.[id] ?? 0,
        fmt = (v: number) => v.toLocaleString("en-AU");
      const item = inventoryDefinition(id);
      return {
        kind: "entry",
        id: "core-" + id,
        title: products.get(id)?.name ?? item.name,
        icon: (ui, r) => drawInventoryIcon(ui, item, r),
        detail: !stock
          ? "Checking cargo…"
          : held >= n
            ? "Ready"
            : fmt(n - held) + " more needed",
        meta: (stock ? fmt(held) : "…") + " / " + fmt(n),
        level: Math.min(1, held / n),
      };
    }),
    {
      kind: "text",
      text: "Keep one large crate empty. Move the core from Output to that crate. At the helm, open Ship, then Services and Place station core.",
      tone: "muted",
    },
  ];
}

export function openOwnStationService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  build?: () => Promise<void>,
  options?: { mode?: "place"; shipId?: string },
) {
  const { db } = connection;
  const ready = [...db.ownStationOffers.iter()].find((row) => !row.ownId);
  const wantPlace =
    options?.mode === "place" || (!ownStationsHere(db).length && !!ready);
  if (wantPlace && ready) {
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
        const current = db.ownStationOffers.id.find(ready.id);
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
  const initialActor = activeCharacter(db);
  const initialStations = ownStationsHere(db);
  let selectedId =
    (options?.shipId &&
      initialStations.find((s) => s.shipId === options.shipId)?.shipId) ||
    (initialActor?.shipId &&
      initialStations.find((s) => s.shipId === initialActor.shipId)?.shipId) ||
    initialStations[0]?.shipId ||
    "";
  const currentStation = () => {
    const stations = ownStationsHere(db);
    const picked = stations.find((s) => s.shipId === selectedId) ?? stations[0];
    if (picked && picked.shipId !== selectedId) {
      selectedId = picked.shipId;
      stationName = picked.name;
    }
    return { stations, own: picked };
  };
  let stationName =
    initialStations.find((s) => s.shipId === selectedId)?.name ?? "";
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
  let loaded = false;
  const metal = initialStations.length
    ? undefined
    : connection
        .subscriptionBuilder()
        .onApplied(() => {
          if (disposed) metal?.unsubscribe();
          else {
            loaded = true;
            invalidate();
          }
        })
        .subscribe([tables.ownBuildingMetal]);
  if (metal) {
    db.ownBuildingMetal.onInsert(invalidate);
    db.ownBuildingMetal.onUpdate(invalidate);
    db.ownBuildingMetal.onDelete(invalidate);
  }
  const guests = (shipId: string) =>
    [...db.ownStationGuests.iter()]
      .filter((g) => g.shipId === shipId)
      .sort((a, b) => a.name.localeCompare(b.name));
  async function set(
    shipId: string,
    guest: string,
    change: { allow: boolean; uses: boolean },
    done?: () => void,
  ) {
    if (pending || disposed || !connection.isActive) return;
    pending = true;
    error = ending = "";
    invalidate();
    try {
      await connection.reducers.setStationGuest({
        shipId,
        name: guest,
        ...change,
      });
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
    const { stations, own } = currentStation();
    if (!own) {
      const actor = activeCharacter(db);
      const ship = actor && db.visibleShipMotion.shipId.find(actor.shipId);
      return coreInstructions(
        coreWorkshop(ship, db.visibleStations.iter()),
        loaded && actor
          ? coreStock(
              actor.shipId,
              db.ownShipCargoContainers.iter(),
              db.ownBuildingMetal.iter(),
            )
          : undefined,
      );
    }
    const actor = activeCharacter(db);
    const aboard = actor?.shipId === own.shipId;
    const many = stations.length > 1;
    const list = guests(own.shipId),
      full = list.length >= OWN_STATION.guests,
      known = new Set(list.map((g) => g.name)),
      near = peopleNear(db)
        .filter((n) => !known.has(n))
        .slice(0, 4),
      wanted = name.trim();
    const systemName = STAR_SYSTEMS.find((s) => s.id === own.systemId)?.name;
    return [
      ...(many
        ? [
            {
              kind: "heading" as const,
              text: "Your stations",
              icon: "home" as const,
              trailing: `${stations.length}`,
            },
            ...stations.map((s): ServiceRow => ({
              kind: "button",
              id: `station-pick-${s.shipId}`,
              text:
                actor?.shipId === s.shipId
                  ? `${nameText(s.name)} (here)`
                  : nameText(s.name),
              beside: true,
              primary: s.shipId === own.shipId,
              run: () => {
                selectedId = s.shipId;
                stationName = s.name;
                ending = "";
                error = "";
                invalidate();
              },
            })),
            ...(systemName
              ? [
                  {
                    kind: "text" as const,
                    tone: "muted" as const,
                    text: `${nameText(own.name)} · ${systemName}`,
                  },
                ]
              : []),
          ]
        : []),
      {
        kind: "button",
        id: "station-build",
        text: many ? `Build on ${nameText(own.name)}` : "Build on this station",
        pending,
        disabled: !build || !aboard,
        run: () => void openStationBuilder(),
      },
      {
        kind: "text",
        tone: "normal",
        text: aboard
          ? "Add hull tiles, then place a room. Use a cargo hold for machines. Build by hand while aboard, or fit a powered drone bay."
          : `At the helm, select ${many ? nameText(own.name) : "this station"} within 3 km. Once the core unfolds, choose Dock for me. Leave the helm and walk through the airlock.`,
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
        ...{
          kind: "heading",
          text: many ? `Guests · ${nameText(own.name)}` : "Guests",
          icon: "users",
        },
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
          ...{
            kind: "switch",
            id: `station-uses-${own.shipId}-${guest.characterId}`,
          },
          label: guest.name,
          description: guest.uses
            ? "Uses your storages and machines"
            : "Walks in and out, nothing more",
          on: guest.uses,
          disabled: pending,
          change: (uses: boolean) =>
            void set(own.shipId, guest.name, { allow: true, uses }),
        },
        ending === `${own.shipId}:${guest.characterId}`
          ? {
              ...{
                kind: "button",
                id: `station-end-${own.shipId}-${guest.characterId}`,
              },
              ...{
                text: `Yes, ${guest.name} stays out`,
                danger: true,
                pending,
              },
              run: () =>
                void set(own.shipId, guest.name, { allow: false, uses: false }),
            }
          : {
              ...{
                kind: "button",
                id: `station-out-${own.shipId}-${guest.characterId}`,
              },
              text: "Take the pass back",
              run: () => {
                ending = `${own.shipId}:${guest.characterId}`;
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
          void set(
            own.shipId,
            wanted,
            { allow: true, uses: false },
            () => (name = ""),
          ),
      },
      ...near.map((who): ServiceRow => ({
        ...{
          kind: "button",
          id: `station-near-${own.shipId}-${who}`,
          beside: true,
        },
        ...{ text: `Pass for ${who}`, pending, disabled: full },
        run: () => void set(own.shipId, who, { allow: true, uses: false }),
      })),
    ];
  }
  const display = createServiceWindow(() => {
    const { own } = currentStation();
    return {
      title: own ? nameText(own.name) : "How to build a station",
      ...{ icon: "home", rows: rows(), pending },
    };
  }, close);
  return {
    display,
    dispose() {
      disposed = true;
      if (metal) {
        if (metal.isActive()) metal.unsubscribe();
        db.ownBuildingMetal.removeOnInsert(invalidate);
        db.ownBuildingMetal.removeOnUpdate(invalidate);
        db.ownBuildingMetal.removeOnDelete(invalidate);
      }
    },
  };
}
