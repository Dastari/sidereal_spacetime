import {
  isShortWork,
  readPassing,
  type CrewWorkKind,
  type CrewWorkState,
} from "@sidereal/render/crew/crew-work";
import type { TipBox, TipCommand } from "./object-tip";
import { HAND_START } from "./prefab-objects";
import { REFILL_SUIT_PROPELLANT } from "./suit-propellant";

export { isShortWork };

/** A row of `visible_crew_work`. */
export interface CrewWorkRow {
  characterId: string;
  kind: string;
  x: number;
  y: number;
  heightM: number;
  startedMicros: bigint;
  thing?: string;
  passedMicros?: bigint;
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
          thing: readPassing(row.thing, row.passedMicros),
        }),
      );
    }
    out.set(row.characterId, work);
  }
  return out;
}

/** Hands over the bench of the field, for as long as its cue: the body has it before its knee. */
export function addBenchWork(
  works: Map<string, CrewWorkState>,
  cues: Iterable<{
    characterId: string;
    ability: string;
    startedMicros?: bigint;
  }>,
) {
  for (const { characterId, ability, startedMicros } of cues)
    if (ability === "field-bench")
      works.set(characterId, {
        ...{ kind: "build", key: `bench-${startedMicros ?? 0n}` },
        ...{ x: 0, y: 0, heightM: BENCH_TOP_M },
      });
}
/** Top of the bench over the floor, metres (`skill-gear-r001/bench.glb`). */
const BENCH_TOP_M = 0.4;

/** Before a counter with somebody behind it one talks, before a map, a sign or goods one reads, and at
 * everything else that opens a window one types. */
const workOfPanel = (panel: string): CrewWorkKind =>
  /^(talk:|contraband$)/.test(panel)
    ? "talk"
    : /^(read:|station-map|shop:[^:]+:)/.test(panel)
      ? "read"
      : "type";

/** What the hands do for a command. Nothing where the body does something of its own. */
export function workOfCommand(command: TipCommand): CrewWorkKind | undefined {
  switch (command.kind) {
    case "panel":
      return workOfPanel(command.panel);
    case "container":
      return "search";
    case "object":
      // A locker or a crate aboard. A switch that is thrown by hand, a hose to the suit.
      if (/^(open-storage|repair-stock)$/.test(command.action)) return "search";
      if (command.action === "component-control") return "type";
      if (command.action === "trade") return "talk";
      return command.action === REFILL_SUIT_PROPELLANT ||
        command.action.startsWith(HAND_START) ||
        command.action.startsWith("repair-bay:")
        ? "touch"
        : undefined;
    case "repair-machine":
      return "mend";
    case "fixture":
      // A small machine is fed by hand, through its gates.
      return command.action.byHand ? "search" : "touch";
    case "button":
    case "take-all":
    case "storage":
    case "lock":
    case "door":
    case "lift":
    case "airlock":
    case "drill":
    case "screen":
    case "ship-screen":
      return "touch";
    case "carry":
      // Into a storage or out of it: the server says where.
      return command.action === "lift" ? "touch" : undefined;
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
/** A load is through the hands after this time. */
const LOAD_MS = 1200;
/** Whoever has moved further than this since has walked away, metres. */
const LEFT_M = 0.2;
/** After a step of its own, the news of it take so long to get here. */
const SETTLES_MS = 700;
/** The window of a lock makes room for the one of the storage behind it. */
const TURNS_UP_MS = 900;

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
    settled = 0,
    /** Until then an open window is still the one before. */
    turnsUp = 0,
    /** Its window has been seen open: from then on it lasts as long as that. */
    opened = false,
    /** What the server began by itself: a load that goes into a storage or comes out of it. */
    begun: string | undefined,
    /** What went through these hands before the player came. */
    before: string | undefined,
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
    if (work && !isShortWork(work.kind) && told) tell(undefined);
    work = undefined;
  };
  return {
    command(
      command: TipCommand,
      box: TipBox,
      body: { x: number; y: number },
      /** It has just come here with a step. */
      stepped = false,
    ) {
      const kind = workOfCommand(command);
      if (!kind) return;
      place = workPlace(kind, box, body);
      start(kind, place, body);
      settled = stepped ? now() + SETTLES_MS : 0;
      turnsUp = 0;
    },
    /** What the hands were at has been unlocked, and now they go into it. */
    reachIn(body: { x: number; y: number }) {
      if (!place) return;
      start("search", place, body);
      turnsUp = now() + TURNS_UP_MS;
    },
    /**
     * Once per picture. `open`: a window of the thing is open. `lock`: what is done to a lock now.
     * `said`: what the server says of these hands.
     */
    read(
      body: { x: number; y: number } | undefined,
      open: boolean,
      lock: "pick" | "cut" | undefined,
      said?: CrewWorkState,
    ): CrewWorkState | undefined {
      if (!body) {
        work = place = undefined;
        return undefined;
      }
      if (now() < settled) from = { ...body };
      const moved = Math.hypot(body.x - from.x, body.y - from.y) > LEFT_M;
      if (moved) place = undefined;
      before ??= said?.thing?.key ?? "";
      if (said?.kind === "build") return said;
      const load = /^(stow|fetch|take|give|use)$/.test(said?.kind ?? "")
        ? said
        : undefined;
      if (load && load.key !== begun && !lock) {
        // Not what was over before the player came.
        if (begun !== undefined) {
          [work, from] = [load, { ...body }];
          until = now() + LOAD_MS;
        }
        begun = load.key;
      } else begun ??= "";
      if (lock) {
        if (work?.kind !== lock)
          start(lock, place ?? { ...body, heightM: 0.95 }, body);
        until = Infinity;
        return work;
      }
      if (!work) return said?.kind === "mend" ? said : undefined;
      // The server ends it by itself for whoever walks.
      // A button stays where it was pressed. After stepping into EVA its
      // coordinates belong to the old deck and cannot guide the suit's hands.
      // The arms finish with a load on the way. Kept any longer, the body would turn
      // back to that place at every stop.
      if (
        moved &&
        (work.kind === "touch" || !isShortWork(work.kind) || now() > until)
      )
        end(false);
      else if (work.kind === "pick" || work.kind === "cut") end();
      else if (/^(type|search|talk|read)$/.test(work.kind)) {
        opened ||= open && now() >= turnsUp;
        if (opened ? !open : now() > until) end();
      } else if (work.kind === "mend" && now() > until) end();
      // What goes in or out while the window is open goes through the hands too.
      const thing = said?.thing;
      if (work && work !== said && thing && thing.key !== before)
        if (work.thing?.key !== thing.key) work = { ...work, thing };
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
