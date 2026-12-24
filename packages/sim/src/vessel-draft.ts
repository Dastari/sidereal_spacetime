/**
 * Drafts of vessels in developer mode (#876): what a client may ask for, what it gets, and the words
 * for a step. A draft is a design to work on. It changes nothing in the world, and what is built
 * from a design knows nothing of the draft.
 */
import {
  parseShipPrefabJson,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { readVesselName } from "./developer-change";
import {
  readVesselCommands,
  vesselPieceName,
  vesselPieces,
  type VesselCommand,
  type VesselProblem,
} from "./vessel-edit";

/** Older steps than these cannot be taken back any more; the design itself loses nothing. */
export const VESSEL_DRAFT_STEPS = 200;
export const VESSEL_DRAFTS_MOST = 200;
/** With the removed ones, which are kept. */
export const VESSEL_DRAFTS_KEPT = 1000;
const CHANGE_MOST = 400_000;

export type VesselDraftChange =
  /** From a design of the game, or from a file that was exported before. */
  | { do: "open"; name: string; design: string }
  | { do: "open"; name: string; document: ShipPrefabDocumentV1 }
  | { do: "edit"; commands: VesselCommand[] }
  | { do: "undo" }
  | { do: "redo" }
  | { do: "rename"; name: string }
  /** Out of the list. Nothing is lost: "bring" puts it back. */
  | { do: "drop" }
  | { do: "bring" };

/** The change, with nothing in it that was not asked for, or what is wrong with it. */
export function readVesselDraftChange(
  json: string,
): VesselDraftChange | { readonly wrong: string } {
  if (json.length > CHANGE_MOST) return { wrong: "The change is too long" };
  try {
    const v = JSON.parse(json) as Record<string, unknown> | null;
    switch (v?.do) {
      case "open": {
        const name = readVesselName(v.name);
        if (typeof v.design === "string")
          return { do: "open", name, design: v.design };
        return {
          ...{ do: "open", name },
          document: parseShipPrefabJson(JSON.stringify(v.document) ?? "null"),
        };
      }
      case "edit":
        return { do: "edit", commands: readVesselCommands(v.commands) };
      case "rename":
        return { do: "rename", name: readVesselName(v.name) };
      case "undo":
      case "redo":
      case "drop":
      case "bring":
        return { do: v.do };
      default:
        return { wrong: "Unknown change" };
    }
  } catch (error) {
    return { wrong: error instanceof Error ? error.message : "Invalid change" };
  }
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
      return `${VERBS[c.do]} ${old}`;
    });
  return words.length > 1
    ? `${words[0]} and ${words.length - 1} more`
    : (words[0] ?? "");
}

// ------------------------------------------------------------------ what the server answers

export interface VesselDraftRow {
  readonly id: string;
  readonly name: string;
  /** The design it began with, or "" when it came from a file. */
  readonly from: string;
  /** Goes with every change; a change based on an older one is refused. */
  readonly revision: string;
  readonly by: string;
  readonly micros: string;
  readonly dropped: boolean;
}
export interface VesselDraftList {
  readonly drafts: readonly VesselDraftRow[];
  /** What a new draft can begin with. */
  readonly designs: readonly {
    readonly id: string;
    readonly name: string;
    readonly detail: string;
    /** A plan that is not issued yet. */
    readonly plan: boolean;
  }[];
}
export interface VesselDraftStepRow {
  readonly n: number;
  readonly words: string;
  readonly by: string;
  readonly micros: string;
  /** Taken back; Redo brings the first of these again. */
  readonly undone: boolean;
}
export interface VesselDraftDetail extends VesselDraftRow {
  readonly document: ShipPrefabDocumentV1;
  /** Oldest first. */
  readonly steps: readonly VesselDraftStepRow[];
  readonly problems: readonly VesselProblem[];
}
