/**
 * How far the way into the game is: the parts of the program that do the work
 * tell it here, and the loading screen reads it. No engine and no page in here.
 */

/** In the order they are named on screen when several run at once. */
export const LOAD_STEPS = [
  "program",
  "connect",
  "join",
  "place",
  "crew",
  "space",
  "finish",
] as const;
export type LoadStep = (typeof LOAD_STEPS)[number];

/** Seconds a step takes on an ordinary computer, until its own times are known. */
export const LOAD_SECONDS: Readonly<Record<LoadStep, number>> = {
  program: 1.5,
  connect: 1,
  join: 0.7,
  place: 1.5,
  crew: 1.2,
  space: 0.8,
  finish: 3,
};

interface Running {
  from: number;
  /** Finished part of it, 0 to 1. */
  part: number;
  done?: number;
  /** What is being made now, by its name in the game. */
  subject?: string;
  /** What keeps it from finishing, for a step that waits. */
  waiting: readonly string[];
}
export interface LoadStepNow {
  step: LoadStep;
  /** Seconds since it began. */
  seconds: number;
  part: number;
  done: boolean;
  subject?: string;
  waiting: readonly string[];
}

export function createLoadProgress(
  now: () => number = () => performance.now(),
  measure: (step: LoadStep, from: number, to: number) => void = () => {},
) {
  const steps = new Map<LoadStep, Running>();
  let moved = now();
  return {
    /** Starts a step again, also one that was finished. */
    begin(step: LoadStep, subject?: string) {
      const old = steps.get(step);
      if (old && old.done === undefined) {
        old.subject = subject ?? old.subject;
        return;
      }
      steps.set(step, { from: now(), part: 0, waiting: [], subject });
      moved = now();
    },
    /** `part` only grows; a changed subject counts as progress too. */
    advance(
      step: LoadStep,
      part: number,
      subject?: string,
      waiting: readonly string[] = [],
    ) {
      const running = steps.get(step);
      if (!running || running.done !== undefined) return;
      if (part > running.part || (subject && subject !== running.subject))
        moved = now();
      running.part = Math.max(running.part, Math.min(1, part));
      running.subject = subject ?? running.subject;
      running.waiting = waiting;
    },
    end(step: LoadStep) {
      const running = steps.get(step);
      if (!running || running.done !== undefined) return;
      running.done = moved = now();
      running.part = 1;
      measure(step, running.from, running.done);
    },
    /** Every step that has begun. */
    steps: (): LoadStepNow[] =>
      LOAD_STEPS.flatMap((step) => {
        const running = steps.get(step);
        if (!running) return [];
        const { from, part, done, subject, waiting } = running;
        return [
          {
            step,
            part,
            subject,
            waiting,
            done: done !== undefined,
            seconds: ((done ?? now()) - from) / 1000,
          },
        ];
      }),
    /** Seconds since anything last got further. */
    quiet: () => (now() - moved) / 1000,
  };
}
export type LoadProgress = ReturnType<typeof createLoadProgress>;

/** One entry at a time is under way in a page. The times also stand in the
 * browser's own performance tools, as `sidereal:<step>`. */
export const loadProgress = createLoadProgress(undefined, (step, from, to) => {
  performance.measure?.(`sidereal:${step}`, { start: from, end: to });
});
