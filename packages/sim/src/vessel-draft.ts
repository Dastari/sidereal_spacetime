/** What is special about drafts of vessels (`developer-draft.ts`): the words for a step. */
import { UNDER_FLOOR } from "./vessel-lines";
import { wallWords } from "./vessel-walls";
import { G } from "@sidereal/content/construction-grammar";
import { shipRoomStamp } from "@sidereal/content/ship-room-stamps";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { DraftChange, DraftDetail } from "./developer-draft";
import { fighterModuleWords } from "./fighter-modules";
import { lookChanges, lookLabel, shipLookOf } from "./ship-look";
import {
  vesselPieceName,
  vesselPieces,
  type VesselCommand,
} from "./vessel-edit";

export type VesselDraftChange = DraftChange<
  ShipPrefabDocumentV1,
  VesselCommand
>;
export type VesselDraftDetail = DraftDetail<ShipPrefabDocumentV1>;

/** What a design says about itself. It changes nothing that is built. */
export type VesselAbout = Pick<
  ShipPrefabDocumentV1,
  "role" | "faction" | "description"
>;
export type VesselAboutCommand = { do: "about" } & VesselAbout;
export const VESSEL_ABOUT_MAX = {
  role: 40,
  faction: 40,
  description: 400,
} as const;
/** Undefined: another kind of step. Throws for one that cannot be read. */
export function readAboutCommand(
  value: unknown,
): VesselAboutCommand | undefined {
  const [c, more] = Array.isArray(value) ? (value as unknown[]) : [];
  if (more !== undefined || !c || typeof c !== "object") return undefined;
  const v = c as Record<string, unknown>;
  if (v.do !== "about") return undefined;
  const text = (key: keyof VesselAbout) => {
    const said = v[key];
    if (typeof said !== "string" || said.trim().length > VESSEL_ABOUT_MAX[key])
      throw new Error(
        `The ${key} of a design is a text of at most ${VESSEL_ABOUT_MAX[key]} letters`,
      );
    return said.trim();
  };
  return {
    do: "about",
    role: text("role"),
    faction: text("faction"),
    description: text("description"),
  };
}
export function describeVessel(
  doc: ShipPrefabDocumentV1,
  { do: _, ...about }: VesselAboutCommand,
) {
  const { role, faction, description } = doc;
  return {
    document: { ...doc, ...about },
    undo: [{ do: "about" as const, role, faction, description }],
    words: "Changed what the design says",
  };
}

const VERBS = {
  place: "Placed",
  move: "Moved",
  turn: "Turned",
  remove: "Took out",
  replace: "Replaced",
  restore: "Put back",
} as const;
/** A step in a few words, for the list of steps and the undo button. */
export function vesselStepWords(
  before: ShipPrefabDocumentV1,
  commands: readonly VesselCommand[],
  catalog: PrefabComponentCatalog,
): string {
  const names = new Map(
      vesselPieces(before, catalog).map(({ id, name }) => [id, name]),
    ),
    words = commands.map((c) => {
      const named = (what: string) => vesselPieceName(what, catalog),
        old = "id" in c ? (names.get(c.id) ?? c.id) : "";
      if (c.do === "place") {
        names.set(c.id, named(c.what));
        return `${VERBS.place} ${named(c.what)}`;
      }
      if (c.do === "restore") return `${VERBS.restore} ${named(c.piece.what)}`;
      if (c.do === "replace")
        return `${VERBS.replace} ${old} with ${named(c.what)}`;
      if (c.do === "hull-add")
        return c.shape && c.shape !== "square"
          ? `Added ${G.shapeTiles[c.shape].label} hull tile`
          : "Added hull tile";
      if (c.do === "hull-remove") return "Removed hull tile";
      if (c.do === "look")
        return lookLabel(lookChanges(shipLookOf(before), c.look));
      if (c.do === "module") return fighterModuleWords(c);
      if (c.do === "module-restore") return "Put back the old parts";
      if (c.do === "under-floor") return `${UNDER_FLOOR} changed`;
      if (c.do === "room-stamp")
        return `Added ${shipRoomStamp(c.stamp)?.name ?? "room"}`;
      if (c.do === "room-move") {
        const rm = before.rooms.find((r) => r.id === c.id);
        return `Moved ${rm?.label ?? "room"}`;
      }
      if (c.do === "room-remove") {
        const rm = before.rooms.find((r) => r.id === c.id);
        return `Took out ${rm?.label ?? "room"}`;
      }
      if (c.do === "room-restore") return `Put back ${c.room.label}`;
      if (c.do === "wall" || c.do === "room-part" || c.do === "walls-restore")
        return wallWords(c);
      return `${VERBS[c.do]} ${old}`;
    });
  return words.length > 1
    ? `${words[0]} and ${words.length - 1} more`
    : (words[0] ?? "");
}

export * from "./vessel-decks";
