import { LEVELS } from "@sidereal/content/progression";
import { levelProgress } from "@sidereal/sim/progression";
import type {
  CharacterEntry,
  EntryCast,
  EntryItem,
} from "@sidereal/canvas-ui/entry";
import { evaSuitCheck } from "@sidereal/content/crew-wardrobe";
import { STARTER_EQUIPMENT } from "@sidereal/content/definition-references";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import type { DbConnection } from "@sidereal/net";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { CharacterPreviewAppearance } from "@sidereal/render/character-preview";
import type { StageCharacter } from "@sidereal/render/character-stage";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { equippedItems } from "./crewmates";
import { equipmentAppearance } from "./inventory";
import { createOperationId } from "./operation-id";

/** The server's cap (MAX_CHARACTERS_PER_ACCOUNT), used only to show free slots. */
export const CHARACTER_SLOTS = 4;

type Rows<T> = { iter(): Iterable<T> };
type ActiveRow = { characterId: string; revision: bigint };
type OwnedDb<T> = {
  ownCharacters: Rows<T>;
  /** Absent only in partial test doubles. */
  ownActiveCharacter?: Rows<ActiveRow>;
};
export function activeCharacterRow(
  db: Pick<OwnedDb<never>, "ownActiveCharacter">,
) {
  return [...(db.ownActiveCharacter?.iter() ?? [])][0];
}
/** The account's one active character, as the server resolves it. With several
 * characters and no selection there is none; never pick one arbitrarily. */
export function activeCharacter<T extends { id: string }>(
  db: OwnedDb<T>,
): T | undefined {
  const owned = [...db.ownCharacters.iter()];
  const active = activeCharacterRow(db);
  if (active) return owned.find((row) => row.id === active.characterId);
  return owned.length === 1 ? owned[0] : undefined;
}
export function activeAppearance<T extends { characterId: string }>(
  db: OwnedDb<{ id: string }> & { ownAppearance: Rows<T> },
): T | undefined {
  const id = activeCharacter(db)?.id;
  return [...db.ownAppearance.iter()].find((row) => row.characterId === id);
}

const parseLook = (json: string | undefined): CrewAppearance => {
  try {
    return json ? JSON.parse(json) : {};
  } catch {
    return {};
  }
};
type WornItem = {
  definitionId: string;
  equipmentSlot: string;
  look?: string;
};
export function dressed(
  look: CrewAppearance,
  worn: readonly WornItem[],
): CharacterPreviewAppearance {
  const { crewAppearance, heldItem } = equipmentAppearance(worn, look);
  return { ...crewAppearance, equipmentItem: heldItem ?? undefined };
}

/** What the 3D stage shows, with unsaved edits over the worn equipment. */
export const stageCharacters = (cast: readonly EntryCast[]): StageCharacter[] =>
  cast.flatMap(({ id, look, character }) => {
    if (character?.unseen) return [];
    const appearance =
      character?.look === look
        ? character.appearance
        : dressed(
            look,
            character
              ? (character.equipment ?? []).map((item) => ({
                  definitionId: item.definition?.id ?? "",
                  equipmentSlot: item.slot,
                }))
              : STARTER_EQUIPMENT,
          );
    return [{ id, preset: look.outfit ?? "engineer", appearance }];
  });

/** Equipped catalogue ids by character, from the server's roster view. An older
 * server has no such view, so a character may be missing. */
export function rosterEquipment(
  rows: Iterable<{ characterId: string; equipmentJson: string }>,
) {
  const worn = new Map<string, readonly WornItem[]>();
  for (const { characterId, equipmentJson } of rows)
    try {
      worn.set(characterId, equippedItems(JSON.parse(equipmentJson)));
    } catch {
      // Treat an unreadable row as missing.
    }
  return worn;
}

/** Read the roster for the entry screen. Vitals and item details exist only for the
 * active character. Without the roster view, another character keeps the outfit it
 * was last seen in. */
export function createRosterReader() {
  const lastWorn = new Map<string, readonly WornItem[]>();
  return {
    read(
      db: DbConnection["db"],
      extra: { location?: string; helmetOpen?: boolean } = {},
    ): CharacterEntry[] {
      const active = activeCharacter(db);
      const progress = [...(db.ownProgress?.iter() ?? [])];
      const ships = [...db.ownShips.iter()];
      // Aboard a station, a character's "ship" is that station. The server tells of those in the
      // system of the active character only; the others are known by their plan.
      const stations = [
        ...(db.visibleStations?.iter() ?? []),
        ...STATION_PLANS.map(({ id, name }) => ({ stationId: id, name })),
      ];
      const looks = [...db.ownAppearance.iter()];
      const summaries = [...(db.ownRosterEquipment?.iter() ?? [])];
      const equipped = rosterEquipment(summaries);
      // The server sends rows in no fixed order, and an update moves a row in the
      // cache. Slots must not change places.
      const rows = [...db.ownCharacters.iter()].sort((a, b) =>
        a.id < b.id ? -1 : 1,
      );
      return rows.map((row) => {
        const saved = looks.find((entry) => entry.characterId === row.id),
          look = parseLook(saved?.appearanceJson);
        const station = stations.find(
          ({ stationId }) => stationId === row.shipId,
        );
        const shipName = !row.shipId
          ? "No ship assigned"
          : (ships.find((ship) => ship.id === row.shipId)?.name ??
            station?.name ??
            "Another ship");
        const xp = progress.find((p) => p.characterId === row.id);
        // A ship in the account's fleet is only a location if the character
        // occupies it. EVA and station visits take precedence over that row.
        const location =
          (row.id === active?.id ? extra.location : undefined) ??
          station?.name ??
          ships.find((item) => item.id === row.shipId)?.name;
        const entry: CharacterEntry = {
          level: xp
            ? levelProgress(Number(xp.experience), LEVELS).level
            : summaries.find((s) => s.characterId === row.id)?.level,
          ...(location && { location }),

          id: row.id,
          name: row.name,
          shipName,
          onStation: !!station,
          look,
          // A new character is here before their look. Until then nobody is shown, not somebody else.
          ...(!saved && { unseen: true }),
          appearance: dressed(
            look,
            equipped.get(row.id) ?? lastWorn.get(row.id) ?? [],
          ),
        };
        // The inventory projection belongs to the connected active character.
        const inventory =
          row.id === active?.id && row.connected
            ? [...db.ownInventoryState.iter()][0]
            : undefined;
        if (!inventory) return entry;
        const items = [...db.ownInventoryItems.iter()];
        const describe = (item: (typeof items)[number]): EntryItem => {
          const definition = itemDefinitionOf(item);
          return {
            id: item.id,
            name: definition?.name ?? "Item",
            slot: item.equipmentSlot,
            definition,
          };
        };
        const worn = items.filter((item) => !!item.equipmentSlot);
        lastWorn.set(row.id, worn);
        const vitals = [...db.ownCharacterVitals.iter()].find(
          (entry) => entry.characterId === row.id,
        );
        // The server keeps reserves even in civilian clothes. Only show them
        // beside the character who is wearing a complete EVA set.
        const protection = evaSuitCheck(
          worn.map(({ equipmentSlot, definitionId }) => ({
            slot: equipmentSlot,
            id: definitionId,
          })),
        );
        const suit = protection.ready
          ? [...db.ownEvaSuit.iter()].find(
              (entry) => entry.characterId === row.id,
            )
          : undefined;
        return {
          ...entry,
          appearance: {
            ...dressed(look, worn),
            visorOpen: extra.helmetOpen,
          },

          health: vitals && { value: vitals.health, max: vitals.maxHealth },
          suit: suit && {
            oxygen: {
              value: suit.oxygenLitres,
              max: EVA_SUIT_RESOURCES.maxOxygenLitres,
            },
            power: {
              value: suit.powerJ / 1000,
              max: EVA_SUIT_RESOURCES.maxPowerJ / 1000,
            },
            propellant: {
              value: suit.propellantKg,
              max: EVA_SUIT_RESOURCES.maxPropellantKg,
            },
          },
          carried: {
            massKg: inventory.carriedMassKg,
            limitKg: inventory.carryLimitKg,
          },
          equipment: worn.map(describe),
          quickSlots: [...db.ownInventoryHotbar.iter()]
            .sort((a, b) => a.slot - b.slot)
            .flatMap(({ slot, itemId }) => {
              const item = items.find((entry) => entry.id === itemId);
              return item ? [{ ...describe(item), index: slot + 1 }] : [];
            }),
        };
      });
    },
  };
}

type SelectionConnection = {
  isActive: boolean;
  db: Pick<OwnedDb<never>, "ownActiveCharacter">;
  reducers: {
    selectCharacter(args: {
      characterId: string;
      expectedRevision: bigint;
      operationId: string;
    }): Promise<unknown>;
  };
};
/** Send selections one at a time. While one is on its way only the newest later
 * choice is kept, so quick browsing never queues up a chain of switches. */
export function createCharacterSelector(options: {
  connection: () => SelectionConnection | null;
  onBusy: (busy: boolean) => void;
  onError: (message: string) => void;
}) {
  type Request = { id: string; settle: (accepted: boolean) => void };
  let running = false,
    waiting: Request | undefined;
  async function send({ id, settle }: Request) {
    const connection = options.connection();
    try {
      if (!connection?.isActive)
        throw new Error("Reconnect before choosing a character.");
      const current = activeCharacterRow(connection.db);
      if (current?.characterId !== id)
        await connection.reducers.selectCharacter({
          characterId: id,
          expectedRevision: current?.revision ?? 0n,
          operationId: createOperationId(),
        });
      settle(true);
    } catch (error) {
      if (!waiting) options.onError(plainError(error));
      settle(false);
    }
  }
  return async (id: string) => {
    options.onError("");
    return new Promise<boolean>((settle) => {
      waiting?.settle(false);
      waiting = { id, settle };
      if (running) return;
      running = true;
      options.onBusy(true);
      void (async () => {
        while (waiting) {
          const next = waiting;
          waiting = undefined;
          await send(next);
        }
        running = false;
        options.onBusy(false);
      })();
    });
  };
}

/** Server messages without the transport's error-class prefix. */
export function plainError(error: unknown) {
  return String(error)
    .replace(/^(?:[A-Za-z]*Error:\s*)+/, "")
    .trim();
}
