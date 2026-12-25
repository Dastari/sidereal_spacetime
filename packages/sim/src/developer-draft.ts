/**
 * Drafts in developer mode (#876): what a client may ask for and what it gets, for every kind of
 * thing that is designed. A draft is something to work on. It changes nothing in the world.
 */
import { readVesselName } from "./developer-change";

/** Older steps than these cannot be taken back any more; the design itself loses nothing. */
export const DRAFT_STEPS = 200;
export const DRAFTS_MOST = 200;
/** With the removed ones, which are kept. */
export const DRAFTS_KEPT = 1000;
const CHANGE_MOST = 400_000;

export const DRAFT_KINDS = ["vessel", "station", "system", "people"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export const isDraftKind = (v: unknown): v is DraftKind =>
  DRAFT_KINDS.some((k) => k === v);

/** Read like a draft: how a design is in the game now, as `live:<kind>:<design>`. */
export const LIVE_DRAFT = "live:";
export const liveDraftId = (kind: DraftKind, design: string) =>
  `${LIVE_DRAFT}${kind}:${design}`;

export type DraftChange<Document = unknown, Command = unknown> =
  /** From something the game has, or from a file that was exported before. */
  | { do: "open"; kind: DraftKind; name: string; design: string }
  | { do: "open"; kind: DraftKind; name: string; document: Document }
  | { do: "edit"; commands: readonly Command[] }
  | { do: "undo" }
  | { do: "redo" }
  | { do: "rename"; name: string }
  /** Out of the list. Nothing is lost: "bring" puts it back. */
  | { do: "drop" }
  | { do: "bring" }
  /** Publishes an immutable revision of the design; never modifies live ships. */
  | { do: "publish" };

/** The change, or what is wrong with it. Commands and documents are read by the rules of their kind. */
export function readDraftChange(
  json: string,
): DraftChange | { readonly wrong: string } {
  if (json.length > CHANGE_MOST) return { wrong: "The change is too long" };
  try {
    const v = JSON.parse(json) as Record<string, unknown> | null;
    switch (v?.do) {
      case "open": {
        const { kind } = v,
          name = readVesselName(v.name);
        if (!isDraftKind(kind)) return { wrong: "Unknown kind of draft" };
        return typeof v.design === "string"
          ? { do: "open", kind, name, design: v.design }
          : { do: "open", kind, name, document: v.document };
      }
      case "edit":
        return Array.isArray(v.commands)
          ? { do: "edit", commands: v.commands }
          : { wrong: "Invalid change" };
      case "rename":
        return { do: "rename", name: readVesselName(v.name) };
      case "undo":
      case "redo":
      case "drop":
      case "bring":
      case "publish":
        return { do: v.do };
      default:
        return { wrong: "Unknown change" };
    }
  } catch (error) {
    return { wrong: error instanceof Error ? error.message : "Invalid change" };
  }
}

// ------------------------------------------------------------------ what the server answers

export interface DraftRow {
  readonly id: string;
  readonly kind: DraftKind;
  readonly name: string;
  /** What it began with, or "" when it came from a file. */
  readonly from: string;
  /** Goes with every change; a change based on an older one is refused. */
  readonly revision: string;
  readonly by: string;
  readonly micros: string;
  readonly dropped: boolean;
}
export interface DraftDesign {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  /** A plan that is not issued yet. */
  readonly plan: boolean;
  /** True when this entry is a published immutable blueprint revision. */
  readonly published?: boolean;
  /** Published revision number (1, 2, …) when `published` is true. */
  readonly revision?: number;
  /** Stable design identifier shared across revisions of the same design. */
  readonly designId?: string;
  /** Jump gates of a star system, so that one elsewhere can lead to them. */
  readonly gates?: readonly { readonly id: string; readonly name: string }[];
}
export interface DraftList {
  readonly drafts: readonly DraftRow[];
  /** What a new draft can begin with. */
  readonly designs: readonly DraftDesign[];
}
export interface DraftStepRow {
  readonly n: number;
  readonly words: string;
  readonly by: string;
  readonly micros: string;
  /** Taken back; Redo brings the first of these again. */
  readonly undone: boolean;
}
export interface DraftProblem {
  readonly code: string;
  readonly text: string;
  readonly piece?: string;
  readonly severity?: "error" | "warning";
}
export interface DraftDetail<Document = unknown> extends DraftRow {
  /** Also what an export writes. */
  readonly document: Document;
  /** Oldest first. */
  readonly steps: readonly DraftStepRow[];
  readonly problems: readonly DraftProblem[];
}
