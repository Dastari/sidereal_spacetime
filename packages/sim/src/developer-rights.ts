/**
 * Who may use the developer mode inside the game, and when the character left behind is safe (#876).
 * The server asks these questions; the client only uses them to explain the answer.
 */
export const DEVELOPER_WORKSPACE = "developer";
/**
 * One right for each kind of harm. `developer.design` makes drafts of vessels, which change nothing
 * in the world. Other designs have their own rights already: `definition.*` on `definitions:<kind>`
 * for catalogues, `blueprint.publish` for ships.
 */
export const DEVELOPER_CAPABILITIES = [
  "developer.inspect",
  "developer.edit",
  "developer.design",
] as const;
export type DeveloperCapability = (typeof DEVELOPER_CAPABILITIES)[number];
export const isDeveloperCapability = (v: unknown): v is DeveloperCapability =>
  (DEVELOPER_CAPABILITIES as readonly unknown[]).includes(v);

export interface HeldDeveloperGrant {
  readonly capability: string;
  readonly revoked: boolean;
  readonly expiresMicros: bigint;
}
/** The other rights need the right to look at the world as well. */
export function heldDeveloperRights(
  grants: Iterable<HeldDeveloperGrant>,
  nowMicros: bigint,
): DeveloperCapability[] {
  const held = new Set<string>();
  for (const g of grants)
    if (!g.revoked && g.expiresMicros > nowMicros) held.add(g.capability);
  return held.has("developer.inspect")
    ? DEVELOPER_CAPABILITIES.filter((c) => held.has(c))
    : [];
}

const SECOND = 1_000_000n;
/** So long after entering nobody is protected, so nobody can step out of a shot. */
export const DEVELOPER_SETTLE_MICROS = 5n * SECOND;
/** A fight is over when nobody was hurt and nothing was fired for this long. */
export const DEVELOPER_CALM_MICROS = 30n * SECOND;
/** Farther than this from where they stood, a character is taking part again. */
export const DEVELOPER_STAND_M = 0.5;

export interface LeftCharacter {
  readonly nowMicros: bigint;
  readonly enteredMicros: bigint;
  /** 0: never. */
  readonly lastHurtMicros: bigint;
  readonly lastFiredMicros: bigint;
  readonly movedM: number;
  /** Still aboard what they were aboard. */
  readonly sameFloor: boolean;
  readonly atControls: boolean;
}
export type DeveloperSafety =
  | { readonly safe: true }
  | {
      readonly safe: false;
      readonly why: "moved" | "controls" | "fight" | "settling";
      /** When it will be safe if nothing else happens. */
      readonly fromMicros?: bigint;
    };
/**
 * Whether weapons pass over a character whose player is in developer mode. It never helps in a
 * fight: a hit or a shot starts the wait again, and somebody who walks or flies is in the game.
 */
export function developerSafety(c: LeftCharacter): DeveloperSafety {
  if (c.atControls) return { safe: false, why: "controls" };
  if (!c.sameFloor || !(c.movedM <= DEVELOPER_STAND_M))
    return { safe: false, why: "moved" };
  const last =
      c.lastHurtMicros > c.lastFiredMicros
        ? c.lastHurtMicros
        : c.lastFiredMicros,
    calm = last ? last + DEVELOPER_CALM_MICROS : 0n,
    settled = c.enteredMicros + DEVELOPER_SETTLE_MICROS;
  if (c.nowMicros < calm && calm >= settled)
    return { safe: false, why: "fight", fromMicros: calm };
  if (c.nowMicros < settled)
    return { safe: false, why: "settling", fromMicros: settled };
  return { safe: true };
}

/**
 * The reads are procedures, and a procedure that throws costs the server its whole module instance.
 * So a refusal is an answer like any other, and nobody can slow the game down by asking.
 */
export const refuseDeveloper = (why: string) =>
  JSON.stringify({ refused: why });
/** What the server answered; a refusal is thrown here, where it costs nothing. */
export function readDeveloperAnswer<T>(text: string): T {
  const answer = JSON.parse(text) as unknown;
  if (answer && typeof answer === "object" && "refused" in answer)
    throw new Error(String(answer.refused));
  return answer as T;
}
