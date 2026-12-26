/**
 * What a briefing screen on a wall says: a map with a few places, one headline and
 * at most three facts. Plain data. The server fills it for the character who has
 * read the screen; everybody else gets `BriefingFace`, which holds no facts.
 * The canvas interface draws both (packages/canvas-ui/src/screens).
 */
export type BriefingKind =
  "shipping" | "pirates" | "lost" | "security" | "schedule";
export type BriefingTone = "good" | "warning" | "danger" | "quiet";

/** Signs on the map. `area`: somewhere in here, never an exact place. */
export type BriefingMark =
  "station" | "gate" | "ship" | "lost" | "danger" | "area";
export interface BriefingPlace {
  readonly mark: BriefingMark;
  /** 0..1 of the map, from the left and from the top. */
  readonly at: readonly [x: number, y: number];
  /** Of an area: 0..1 of the map's width. */
  readonly radius?: number;
  readonly label?: string;
}
export interface BriefingMap {
  readonly places: readonly BriefingPlace[];
  /** Lines between points of the map, the way ships fly them. */
  readonly routes: readonly (readonly (readonly [x: number, y: number])[])[];
}

/** For everybody in the room: which kind of screen it is, and no more. */
export interface BriefingFace {
  readonly id: string;
  readonly kind: BriefingKind;
}
export interface BriefingFact {
  readonly label: string;
  readonly value: string;
  readonly tone?: BriefingTone;
}
export interface ScreenBriefing extends BriefingFace {
  readonly headline: string;
  readonly tone?: BriefingTone;
  readonly map?: BriefingMap;
  readonly facts: readonly BriefingFact[];
  /** One or two short sentences, on a page of their own. */
  readonly note?: string;
}
/** How far this character is with a screen. */
export type BriefingReading =
  | { readonly state: "unread" }
  | { readonly state: "reading"; readonly share: number }
  | { readonly state: "read"; readonly briefing: ScreenBriefing };

/** A page holds so much at the size of letters that a wall screen needs. */
export const BRIEFING_LIMITS = {
  ...{ headline: 34, label: 18, value: 14, note: 130, place: 14 },
  ...{ facts: 3, places: 6, routes: 3 },
} as const;

/** What breaks the limits, in words; empty when the briefing fits. */
export function briefingFaults(b: ScreenBriefing): string[] {
  const l = BRIEFING_LIMITS,
    faults: string[] = [];
  const long = (what: string, text: string | undefined, most: number) => {
    if (text && text.length > most)
      faults.push(`${what} "${text}" is longer than ${most} letters`);
  };
  const many = (what: string, n: number, most: number) => {
    if (n > most) faults.push(`${n} ${what}, at most ${most}`);
  };
  long("headline", b.headline, l.headline);
  long("note", b.note, l.note);
  for (const { label, value } of b.facts) {
    long("label", label, l.label);
    long("value", value, l.value);
  }
  for (const { label } of b.map?.places ?? []) long("place", label, l.place);
  many("facts", b.facts.length, l.facts);
  many("places", b.map?.places.length ?? 0, l.places);
  many("routes", b.map?.routes.length ?? 0, l.routes);
  return faults;
}
