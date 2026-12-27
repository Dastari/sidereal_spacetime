/**
 * One number for the whole way into the game, and plain words for what happens.
 * Every step weighs as much as it took the last time on this computer; amounts
 * and speed are shown only while bytes really come in.
 */
import type { EntryProgress } from "@sidereal/canvas-ui/entry";
import type { DownloadState } from "@sidereal/render/asset-downloads";
import {
  LOAD_SECONDS,
  LOAD_STEPS,
  type LoadProgress,
  type LoadStep,
  type LoadStepNow,
} from "@sidereal/render/load-progress";

const TIMES_KEY = "sidereal.entry.seconds.v1";
/** Without any step forward for this long the screen says what it waits for. */
export const QUIET_S = 10;
/** And after this long it offers to start again. */
export const STUCK_S = 20;
const FILES_S = 4;
type Part = LoadStep | "files";
type Times = Record<Part, number>;
type Store = Pick<Storage, "getItem" | "setItem">;

const FILE_WORDS: readonly (readonly [RegExp, string])[] = [
  [/\.js$|\.css$|\.wasm$/, "the game"],
  [/\/assets\/station\/furnish/, "station furniture"],
  [/\/assets\/(?:station|factory)\//, "station parts"],
  [/\/assets\/crew\//, "characters and clothing"],
  [/\/assets\/(?:environment|materials)\//, "the sky"],
  [/\/(?:reviewed-planets|reviewed-stars|assets\/planets)\//, "planets"],
  [/\/assets\/(?:ship|wayfarer|hull|construction|assembly)/, "ship parts"],
  [/\/assets\/(?:equipment|voxels)\//, "equipment"],
];
/** What a file belongs to, in words a player knows. */
export const fileWords = (path: string) =>
  FILE_WORDS.find(([test]) => test.test(path))?.[1] ?? "game files";

const PART_WORDS: readonly (readonly [RegExp, string])[] = [
  [/sign|board|neon|print/i, "signs and screens"],
  [/station|room|furniture/i, "the station"],
  [/crew|avatar|outfit|hair|armor|visor|held/i, "characters"],
  [/planet|star|sky|nebula|asteroid|cloud/i, "planets and sky"],
  [/ship|hull|thruster|prefab|roof/i, "ships"],
];
/** The same for a part of the scene that is not ready to be drawn. */
export const partWords = (name: string) =>
  PART_WORDS.find(([test]) => test.test(name))?.[1] ?? "lights and materials";

const listed = (words: readonly string[]) => {
  const all = [...new Set(words)].slice(0, 3);
  return all.length > 1
    ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`
    : (all[0] ?? "");
};
const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);

/** "12.4 of 38.0 MB · 6.2 MB/s · 4 s left", as much of it as is known. */
export function amountText(
  { bytes, total, rate }: DownloadState,
  settled: boolean,
) {
  const parts = [
    total === undefined
      ? `${megabytes(bytes)} MB`
      : `${megabytes(bytes)} of ${megabytes(total)} MB`,
  ];
  if (rate)
    parts.push(
      rate >= 1e5
        ? `${megabytes(rate)} MB/s`
        : `${Math.max(1, Math.round(rate / 1000))} kB/s`,
    );
  const left = rate && total !== undefined ? (total - bytes) / rate : 0;
  if (settled && left >= 2)
    parts.push(
      left < 90
        ? `${Math.round(left)} s left`
        : `${Math.round(left / 60)} min left`,
    );
  return parts.join(" · ");
}

/** The sentence under "Loading stopped": which file or step, and what to do. */
export function failureText(message: string, file?: string) {
  if (/webgl not supported/i.test(message))
    return "This browser cannot draw the game. Turn on hardware acceleration in its settings, or use another browser.";
  // The words of browsers and of the engine for a file that did not come.
  if (/\b(?:import(?:ed|ing)|fetch|http|network|unable to load)/i.test(message))
    file ??=
      /\/[\w-]+\/[^\s?"']+\.\w+/.exec(
        message.replace(/https?:\/\/[^/\s]+/g, ""),
      )?.[0] ?? "";
  if (file === "")
    return "A part of the game did not arrive. Check your connection and try again.";
  // Some names are nothing but a long number.
  const name = file
    ?.split("/")
    .at(-1)
    ?.replace(/([a-f\d]{8})[a-f\d]{24,}/, "$1…");
  if (file && /import|load|fetch|http|network|download/i.test(message))
    return `The file ${name} (${fileWords(file)}) did not arrive. Check your connection and try again.`;
  const plain = message.replace(/\b(?:[A-Za-z]*Error:\s*)+/g, "").trim();
  return plain || "The game could not load. Try again.";
}

function readTimes(store: Store | undefined): Times {
  const times: Times = { ...LOAD_SECONDS, files: FILES_S };
  try {
    const saved = JSON.parse(store?.getItem(TIMES_KEY) ?? "{}") as object;
    for (const [part, seconds] of Object.entries(saved))
      if (part in times && typeof seconds === "number" && seconds > 0)
        times[part as Part] = Math.max(0.1, Math.min(60, seconds));
  } catch {
    /* Blocked or unreadable storage: the ordinary times will do. */
  }
  return times;
}

export function createEntryProgress(options: {
  load: Pick<LoadProgress, "steps" | "quiet">;
  downloads: () => DownloadState;
  offline?: () => boolean;
  store?: Store;
  now?: () => number;
}) {
  const now = options.now ?? (() => performance.now());
  const times = readTimes(options.store);
  const whole = Object.values(times).reduce((sum, t) => sum + t, 0);
  const began = now();
  let shown = 0,
    readAt = -Infinity,
    files = 0,
    filesEnd = began,
    bytesMoved = now(),
    totalMoved = now(),
    fresh = true,
    deckOnly = false,
    saved = false;
  let state: DownloadState = { bytes: 0, waiting: [] },
    stateAt = -Infinity;
  let words = "",
    wordsAt = -Infinity;

  const look = () => {
    if (now() - stateAt < 200) return state;
    const next = options.downloads();
    if (next.bytes !== state.bytes) bytesMoved = now();
    if (Math.abs((next.total ?? 0) - (state.total ?? 0)) > 2e5)
      totalMoved = now();
    stateAt = now();
    return (state = next);
  };
  /** A running step creeps on by its usual time, so the bar never stands still. */
  const valueOf = ({ done, part, seconds, step }: LoadStepNow) =>
    done ? 1 : Math.max(part, 0.92 * (1 - Math.exp(-seconds / times[step])));

  return {
    read(): EntryProgress {
      const at = now(),
        steps = options.load.steps(),
        of = (step: LoadStep) => steps.find((s) => s.step === step),
        { bytes, total, rate, waiting } = look();
      const coming =
        !!rate && waiting.length > 0 && (total ?? Infinity) - bytes > 5e4;
      // More files are asked for as the way goes on, so early on "all here"
      // means little.
      const most = of("finish")
        ? 1
        : of("place")
          ? 0.9
          : of("program")?.done
            ? 0.5
            : 0.2;
      if (total) files = Math.max(files, Math.min(most, bytes / total));
      if (!waiting.length && of("program")?.done) files = Math.max(files, most);
      if (waiting.length) filesEnd = at;
      const place = of("place");
      const goal =
        deckOnly && place
          ? valueOf(place)
          : (steps.reduce((sum, s) => sum + times[s.step] * valueOf(s), 0) +
              times.files * files) /
            whole;
      const step = Math.max(0, Math.min(0.25, (at - readAt) / 1000));
      readAt = at;
      shown = fresh
        ? Math.min(0.99, goal)
        : Math.max(
            shown,
            Math.min(0.99, shown + (goal - shown) * (1 - Math.exp(-step * 4))),
          );
      fresh = false;

      const current =
        steps.find(({ done, subject }) => !done && subject) ??
        steps.find(({ done }) => !done);
      const says = () => {
        if (!current && of("finish")) return "Opening the game";
        if (!current || current.step === "program")
          return coming ? "Downloading the game" : "Starting the game";
        if (current.step === "connect") return "Connecting to the server";
        if (current.step === "join") return "Finding your character";
        if (current.subject) return `Building ${current.subject}`;
        if (coming) return `Downloading ${fileWords(waiting[0]!)}`;
        return {
          place: "Preparing the place you are in",
          crew: "Preparing your character",
          space: "Preparing the sky",
          finish: "Preparing lights and materials",
        }[current.step];
      };
      // Long enough to read, also when several things finish at once.
      const next = says();
      if (next !== words && at - wordsAt > 500) {
        words = next;
        wordsAt = at;
      }
      const quiet = Math.min(options.load.quiet(), (at - bytesMoved) / 1000);
      const waits = () => {
        if (current?.step === "connect")
          return "The server has not answered yet";
        if (current?.step === "join")
          return "Waiting for the server to say where your character is";
        if (current?.waiting.length)
          return `Still waiting for ${listed(current.waiting.map(partWords))}`;
        if (waiting.length)
          return `Still waiting for ${listed(waiting.map(fileWords))}`;
        return "Still working on it";
      };
      return {
        fraction: shown,
        label: words,
        detail:
          (state.again || quiet >= 3) && options.offline?.()
            ? "This device is offline. The game goes on by itself when it is back"
            : state.again
              ? "Something did not arrive. Trying again"
              : quiet >= QUIET_S
                ? `${waits()} · ${Math.round(quiet)} s`
                : coming
                  ? amountText(state, at - totalMoved > 1500)
                  : undefined,
        stuck: quiet >= STUCK_S,
      };
    },
    /** The bar was off the screen: it comes back at the true place. */
    restart(changingDeck = false) {
      deckOnly = changingDeck;
      fresh = true;
    },
    /** The game is open: remember the times for the next bar. */
    finish() {
      if (saved) return;
      saved = true;
      const steps = options.load.steps();
      const next: Partial<Times> = {
        files: (filesEnd - began) / 1000,
      };
      for (const { step, done, seconds } of steps)
        if (done) next[step] = seconds;
      for (const part of [...LOAD_STEPS, "files"] as const)
        next[part] = Number(
          (times[part] * 0.4 + (next[part] ?? times[part]) * 0.6).toFixed(2),
        );
      try {
        options.store?.setItem(TIMES_KEY, JSON.stringify(next));
      } catch {
        /* Only the look of the next bar depends on it. */
      }
    },
  };
}
