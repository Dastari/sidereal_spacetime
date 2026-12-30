import type { MedkitHudState } from "@sidereal/canvas-ui/medkit-hud";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import { serverNowMs } from "./station-docking";

/** While a medkit (`using`, its definition) is in use the body holds it, whatever is really in hand. Looks only. */
export function medkitInHand<
  T extends { crewAppearance: CrewAppearance; heldItem: string | null },
>(look: T, using: string | undefined): T {
  if (!using) return look;
  const medkit = itemDefinitionOf({ definitionId: using });
  return {
    ...look,
    heldItem: medkit?.crewItemId ?? null,
    crewAppearance: { ...look.crewAppearance, weapon: medkit?.pose ?? "none" },
  };
}

/** The same for another character the renderer draws. */
export function crewWithMedkit<
  T extends { id: string; appearance: CrewAppearance; heldItem: string | null },
>(mate: T, users: ReadonlyMap<string, string>): T {
  const using = users.get(mate.id);
  if (!using) return mate;
  const { crewAppearance, heldItem } = medkitInHand(
    { crewAppearance: mate.appearance, heldItem: mate.heldItem },
    using,
  );
  return { ...mate, appearance: crewAppearance, heldItem };
}

/** The `own_medkit_use` row. */
export interface OwnMedkitRow {
  characterId: string;
  itemId: string;
  startedMicros: bigint;
  finishMicros: bigint;
  readyMicros: bigint;
  sequence: bigint;
  endedMicros: bigint;
  outcome: string;
  healed: number;
}

/**
 * Turns accepted server times into moments on this device's clock. A change seen live is timed from
 * its arrival, so a device clock that is minutes wrong still shows a true 2 s and 20 s. Only a row
 * that was already there on arrival (reconnecting mid-wait) has to trust the device clock.
 */
export function createMedkitClock(
  now = () => performance.now(),
  wallMicros = () => BigInt(Math.round(serverNowMs(now()) * 1000)),
) {
  let character = "";
  let seenStart = 0n;
  let seenSequence = 0n;
  let state: MedkitHudState = {};
  const ms = (micros: bigint) => Number(micros) / 1000;
  return {
    /** `loaded` is false until the subscription has delivered its first rows. */
    read(
      row: OwnMedkitRow | undefined,
      characterId: string | undefined,
      loaded = true,
    ): MedkitHudState | undefined {
      if (!loaded || !characterId) {
        character = "";
        state = {};
        return undefined;
      }
      const first = character !== characterId;
      if (first) {
        character = characterId;
        seenStart = seenSequence = 0n;
        state = {};
      }
      if (row?.characterId !== characterId) return undefined;
      const at = now();
      if (!row.itemId) state = { ...state, use: undefined };
      if (row.itemId && row.startedMicros !== seenStart) {
        const total = ms(row.finishMicros - row.startedMicros);
        const gone = first
          ? Math.max(0, Math.min(total, ms(wallMicros() - row.startedMicros)))
          : 0;
        state = {
          use: {
            itemId: row.itemId,
            startedAt: at - gone,
            finishAt: at - gone + total,
          },
        };
        seenStart = row.startedMicros;
      }
      if (row.sequence !== seenSequence) {
        const total = Math.max(0, ms(row.readyMicros - row.endedMicros));
        const gone = first
          ? Math.max(0, Math.min(total, ms(wallMicros() - row.endedMicros)))
          : 0;
        state = {
          use: state.use,
          wait:
            total > gone
              ? { startedAt: at - gone, readyAt: at - gone + total }
              : undefined,
          // What ended before this player looked is history.
          result: first
            ? undefined
            : { at, outcome: row.outcome, healed: row.healed },
        };
        seenSequence = row.sequence;
      }
      return state;
    },
  };
}
