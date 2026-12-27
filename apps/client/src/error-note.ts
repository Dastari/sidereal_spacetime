/** What went wrong last, in the banner of the game. An old refusal says nothing about what works
 * now, so it goes when the same thing works, and by itself after a while (#1589). */
export type ErrorSource = "move" | "fire" | "autopilot" | "field" | "ship";
/** Long enough to read two lines twice. */
export const ERROR_NOTE_MS = 10_000;
/** Even when the next try works at once, nobody misses it. */
export const ERROR_LEAST_MS = 3_000;

/** Words of the program in a refusal: right for its log, and nothing a player can act on. */
const OF_THE_PROGRAM =
  /\b(revisions?|admission|operation ?ids?|operation identity|uuid|schema|bindings?|canonical|lease|payload conflict|mismatch|replay-conflict)\b/i;
/** What a player reads of it. The log keeps the rest. */
export function playerWords(text: string) {
  const clean = text.replace(/^(?:Uncaught )?\w*Error: /, "");
  if (/input lease/i.test(clean))
    return "This character is played in another window now. Reload this page to play here.";
  if (!OF_THE_PROGRAM.test(clean)) return clean;
  console.warn(clean);
  return "Something changed at the same moment. Try again.";
}

export function createErrorNote(
  show: (text: string) => void,
  /** Something is wrong still, such as a lost connection: the note stays. */
  lasting: () => boolean = () => false,
) {
  let text = "",
    of: ErrorSource | undefined,
    since = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  const fade = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => (lasting() ? fade(ERROR_LEAST_MS) : say("")), ms);
  };
  const say = (
    next: string | ((before: string) => string),
    source?: ErrorSource,
  ) => {
    const now = playerWords(typeof next === "function" ? next(text) : next);
    if (!now && !text) return;
    clearTimeout(timer);
    [text, of, since] = [now, now ? source : undefined, performance.now()];
    if (now) fade(ERROR_NOTE_MS);
    show(now);
  };
  return {
    say,
    /** The player tries it again: the answer comes anew. */
    again(source: ErrorSource) {
      if (text && of === source) say("");
    },
    /** It works by now. */
    worked(source: ErrorSource) {
      if (!text || of !== source) return;
      of = undefined;
      fade(Math.max(0, since + ERROR_LEAST_MS - performance.now()));
    },
    dispose: () => clearTimeout(timer),
  };
}
