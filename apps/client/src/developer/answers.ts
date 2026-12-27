/** What the developer calls of the server answer (packages/world/src/developer-read.ts). */
import type {
  DeveloperKind,
  DeveloperPage,
} from "@sidereal/sim/developer-inspect";
import type { DeveloperSafety } from "@sidereal/sim/developer-rights";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";

export interface FoundPlace {
  readonly systemId: string;
  readonly x: number;
  readonly y: number;
  readonly heading?: number;
}
export interface Found {
  readonly kind: DeveloperKind;
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  readonly vesselId?: string;
  readonly at?: FoundPlace;
}
export interface SearchAnswer {
  readonly groups: readonly {
    readonly kind: DeveloperKind;
    readonly total: number;
    readonly found: readonly Found[];
  }[];
}
interface Moving {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}
export interface LookShip extends Moving {
  readonly id: string;
  readonly name: string;
  /** The character it belongs to, or "". */
  readonly of?: string;
  readonly heading: number;
  readonly omega: number;
  readonly asset: string;
  readonly assetRevision: number;
  readonly revision?: number;
}
export interface LookStation {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  readonly planId: string;
  readonly planRevision: number;
  readonly factionId: string;
  readonly stage: string;
  readonly revision: number;
}
export interface LookPerson {
  readonly id: string;
  readonly characterId: string;
  readonly name: string;
  readonly localX: number;
  readonly localY: number;
  readonly elevation: number;
  readonly deck: number;
  readonly connected: boolean;
  readonly sprinting: boolean;
  readonly outside: boolean;
  readonly dead: boolean;
  readonly seated: boolean;
  readonly aimActive: boolean;
  readonly aimAngle: number;
  readonly shotSequence: string;
  readonly shotX: number;
  readonly shotY: number;
  readonly shotStruck: boolean;
  readonly appearanceJson: string;
  readonly equipmentJson: string;
}
export interface LookBody extends Moving {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly appearance: string;
  readonly seed: number;
  readonly radius: number;
  readonly height: number;
  readonly heading: number;
  readonly omega: number;
}
export interface LookRock {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly radius: number;
  readonly seed: number;
}
/** A production line, or a machine by itself. */
export type LookLine = Pick<
  FactoryLineRow,
  | "id"
  | "instanceId"
  | "deckId"
  | "designId"
  | "name"
  | "x"
  | "y"
  | "layoutJson"
  | "stateJson"
  | "stockJson"
> & { readonly savedMicros: string };
export type LeftSafety =
  | { readonly safe: true }
  | {
      readonly safe: false;
      readonly why: Extract<DeveloperSafety, { safe: false }>["why"];
      readonly fromMicros?: string;
    };
export interface LookAnswer {
  readonly visitor?: boolean;
  readonly micros: string;
  readonly tick: string;
  readonly left?: LeftSafety;
  readonly ships: readonly LookShip[];
  readonly stations: readonly LookStation[];
  readonly people: readonly LookPerson[];
  readonly outside: readonly (Moving & {
    readonly id: string;
    readonly name: string;
  })[];
  readonly bodies?: readonly LookBody[];
  readonly rocks?: readonly LookRock[];
  readonly lines?: readonly LookLine[];
}
export interface VesselAnswer {
  readonly station?: {
    readonly planId: string;
    readonly planRevision: number;
    readonly factionId: string;
    readonly revision: number;
  };
  readonly ship?: {
    readonly instanceId: string;
    readonly name: string;
    readonly revision: number;
    readonly documentJson: string;
    readonly deckId: string;
    readonly floorM: number;
    readonly furnishingsJson: string;
    readonly furnishingRevision: number;
  };
}
export interface InspectAnswer {
  readonly micros: string;
  readonly tables: readonly {
    readonly table: string;
    readonly total: number;
    readonly rows: readonly Readonly<Record<string, unknown>>[];
  }[];
  readonly unread: readonly string[];
}
export type { DeveloperKind, DeveloperPage };
