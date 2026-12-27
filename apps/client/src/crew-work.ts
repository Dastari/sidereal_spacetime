import type {
  CrewWorkKind,
  CrewWorkState,
} from "@sidereal/render/crew/crew-work";
import type { TipBox, TipCommand } from "./object-tip";

/** A row of `visible_crew_work`. */
export interface CrewWorkRow {
  characterId: string;
  kind: string;
  x: number;
  y: number;
  heightM: number;
  startedMicros: bigint;
}
const known = new WeakMap<CrewWorkRow, CrewWorkState>();
/** Whose hands are busy, by character, in the form the renderer takes. */
export function worksOf(rows: Iterable<CrewWorkRow>) {
  const out = new Map<string, CrewWorkState>();
  for (const row of rows) {
    let work = known.get(row);
    if (!work) {
      const { kind, x, y, heightM, startedMicros } = row;
      known.set(
        row,
        (work = {
          ...{ kind: kind as CrewWorkKind, x, y, heightM },
          key: String(startedMicros),
        }),
      );
    }
    out.set(row.characterId, work);
  }
  return out;
}

/** What the hands do for a command. Nothing where the body does something of its own. */
export function workOfCommand(command: TipCommand): CrewWorkKind | undefined {
  switch (command.kind) {
    case "panel":
      return "type";
    case "container":
      return "search";
    case "repair-machine":
      return "mend";
    case "button":
    case "take-all":
    case "storage":
    case "fixture":
    case "lock":
    case "door":
    case "lift":
    case "airlock":
    case "drill":
    case "screen":
    case "ship-screen":
      return "touch";
    case "carry":
      return /^(lift|in)$/.test(command.action) ? "touch" : undefined;
    default:
      return undefined;
  }
}

const between = (n: number, lo: number, hi: number) =>
  Math.max(Math.min(lo, hi), Math.min(hi, n));
/** Where hands go to do this to a thing: its near side, at a height they reach. */
export function workPlace(
  kind: CrewWorkKind,
  [x0, y0, z0, x1, y1, z1]: TipBox,
  body: { x: number; y: number },
) {
  // Into the thing by a hand's breadth, or no further than its middle.
  const deep = kind === "search" ? 0.14 : 0.02,
    into = (n: number, lo: number, hi: number) => {
      const d = Math.min(deep, (hi - lo) / 2);
      return between(n, lo + d, hi - d);
    };
  const comfortable = kind === "touch" ? 1 : 0.9,
    // A push on a plate goes well into it, not to its rim.
    rim = kind === "touch" ? Math.min(0.15, (z1 - z0) / 2) : 0,
    // The top of what is low, and the front of what is tall.
    heightM =
      z1 <= 1.15
        ? between(z1, z0, 1.15)
        : between(comfortable, z0 + rim, z1 - rim);
  return {
    x: into(body.x, x0, x1),
    y: into(body.y, y0, y1),
    heightM: Math.min(3, Math.max(0, heightM)),
  };
}

/** A repair of a machine is over at once, but the hands take their time. */
const MEND_MS = 2600;
/** Whoever has moved further than this since has walked away, metres. */
const LEFT_M = 0.2;

/**
 * What the own hands are at, from the moment of the click. The server is told when it starts and
 * when it ends, for everybody else who looks.
 */
export function createCrewWork(
  tell: (work: Omit<CrewWorkState, "key"> | undefined) => void,
  now = () => performance.now(),
) {
  let count = 0,
    work: CrewWorkState | undefined,
    from = { x: 0, y: 0 },
    until = Infinity,
    /** Its window has been seen open: from then on it lasts as long as that. */
    opened = false,
    place: ReturnType<typeof workPlace> | undefined;
  const start = (
    kind: CrewWorkKind,
    at: ReturnType<typeof workPlace>,
    body: { x: number; y: number },
  ) => {
    work = { kind, ...at, key: `own-${++count}` };
    from = { ...body };
    opened = false;
    // A window that never opens keeps nobody at work.
    until = now() + (kind === "mend" ? MEND_MS : 2000);
    tell({ kind, ...at });
  };
  const end = (told = true) => {
    if (work && work.kind !== "touch" && told) tell(undefined);
    work = undefined;
  };
  return {
    command(command: TipCommand, box: TipBox, body: { x: number; y: number }) {
      const kind = workOfCommand(command);
      if (!kind) return;
      place = workPlace(kind, box, body);
      start(kind, place, body);
    },
    /**
     * Once per picture. `open`: a window of the thing is open. `lock`: what is done to a lock now.
     */
    read(
      body: { x: number; y: number } | undefined,
      open: boolean,
      lock: "pick" | "cut" | undefined,
    ): CrewWorkState | undefined {
      if (!body) {
        work = place = undefined;
        return undefined;
      }
      const moved = Math.hypot(body.x - from.x, body.y - from.y) > LEFT_M;
      if (moved) place = undefined;
      if (lock) {
        if (work?.kind !== lock)
          start(lock, place ?? { ...body, heightM: 0.95 }, body);
        until = Infinity;
        return work;
      }
      if (!work) return undefined;
      // The server ends it by itself for whoever walks.
      if (moved && work.kind !== "touch") end(false);
      else if (work.kind === "pick" || work.kind === "cut") end();
      else if (work.kind === "type" || work.kind === "search") {
        opened ||= open;
        if (opened ? !open : now() > until) end();
      } else if (work.kind === "mend" && now() > until) end();
      return work;
    },
  };
}

/** What is done to the lock whose panel is open. */
export const lockWorkOf = (
  panel: { status: string; actions: readonly string[] } | undefined,
) =>
  !panel?.actions.includes("Stop")
    ? undefined
    : panel.status.startsWith("Cut")
      ? "cut"
      : "pick";
