/**
 * A face that talks (#877): the mouth follows the letters as they appear, the
 * head stresses them a little, and a mood shows in between. It needs no more
 * than the pixel face of a crew body, so it works on somebody across a counter
 * and on a portrait close up. No sound.
 */
export const CREW_MOODS = {
  /** The face of whatever the body is doing. */
  neutral: null,
  friendly: "friendly",
  annoyed: "stern",
  alarmed: "scared",
  amused: "smug",
  worried: "worried",
} as const;
export type CrewMood = keyof typeof CREW_MOODS;

interface TalkingFace {
  setExpression(id: string | null): void;
  setViseme(id: string | null): void;
}

/** Letters a second, and how long a voice stops at the end of a part, seconds. */
const PACE = 24,
  COMMA_S = 0.16,
  STOP_S = 0.34;
/** A mouth holds a shape at least this long, seconds. */
const SHAPE_S = 0.075;
/** Head turns, radians. */
const STRESS = 0.075,
  SWAY = 0.045;

/** The shape of the mouth for a letter; undefined keeps the one before. */
export function visemeOf(letter: string): string | undefined {
  if (/[aáàä]/i.test(letter)) return "A";
  if (/[eiy]/i.test(letter)) return "E";
  if (/[ouwöü]/i.test(letter)) return "O";
  if (/[mbpfv]/i.test(letter)) return "MB";
  return /[a-z0-9']/i.test(letter) ? undefined : "closed";
}
const pauseAfter = (letter: string) =>
  /[.!?…]/.test(letter) ? STOP_S : /[,;:]/.test(letter) ? COMMA_S : 0;

/** How long a text takes to say, seconds. */
export const talkSeconds = (text: string) =>
  [...text].reduce(
    (s, letter, i) =>
      s + 1 / PACE + (i < text.length - 1 ? pauseAfter(letter) : 0),
    0,
  );

export function createCrewTalk(face: TalkingFace) {
  let text = "",
    /** Letters that are out, with the part of the next one. */
    out = 0,
    pause = 0,
    held = 0,
    clock = 0,
    stress = 0,
    level = 0,
    mouth: string | null = null,
    mood: CrewMood = "neutral";
  const nod = { yaw: 0, pitch: 0, roll: 0 };
  const shape = (next: string | null) => {
    if (next === mouth) return;
    mouth = next;
    held = 0;
    face.setViseme(next);
  };
  const say = (next: string) => {
    text = next;
    out = pause = held = 0;
    stress = 1;
  };
  return {
    /** Starts a text; the one before ends at once. */
    say,
    setMood(next: CrewMood) {
      if (next === mood) return;
      mood = next;
      face.setExpression(CREW_MOODS[next]);
    },
    get mood() {
      return mood;
    },
    /** Somebody else reveals the text: this many letters are out now. */
    letters(n: number) {
      out = Math.max(out, Math.min(text.length, n));
      pause = 1;
      const wanted = visemeOf(text[out - 1] ?? " ");
      if (wanted && held >= SHAPE_S) shape(wanted);
    },
    /** Letters that are out. */
    get shown() {
      return Math.floor(out);
    },
    get text() {
      return text;
    },
    get busy() {
      return out < text.length;
    },
    /** To add to the head joint: left, down and to the side, radians. */
    nod,
    /** `still`: reduced motion. All of the text is there and nothing moves. */
    step(dt: number, still = false) {
      if (still) {
        out = text.length;
        shape(null);
        nod.yaw = nod.pitch = nod.roll = level = stress = 0;
        return;
      }
      clock += dt;
      held += dt;
      for (let left = dt; left > 0 && out < text.length;) {
        const wait = Math.min(left, pause);
        pause -= wait;
        left -= wait;
        if (left <= 0) break;
        const at = Math.floor(out),
          part = Math.min(left, (at + 1 - out) / PACE);
        out = Math.min(at + 1, out + part * PACE + 1e-9);
        left -= part;
        if (out < at + 1) break;
        const letter = text[at]!;
        if (out < text.length) pause = pauseAfter(letter);
        const next = text[at + 1];
        // The voice leans on the longer words.
        if (letter === " " && /^\S{5,}/.test(text.slice(at + 1))) stress = 1;
        else if (pause && next) stress = 1;
        const wanted = visemeOf(letter);
        if (wanted && (held >= SHAPE_S || wanted === "closed")) shape(wanted);
      }
      const busy = out < text.length;
      if (!busy) shape(null);
      const ease = 1 - Math.exp(-dt * 9);
      level += ((busy ? 1 : 0) - level) * ease;
      stress = Math.max(0, stress - dt * 3.2);
      const lean = Math.sin(Math.PI * Math.min(1, stress)) * STRESS;
      nod.pitch += (lean * level - nod.pitch) * (1 - Math.exp(-dt * 16));
      nod.yaw = Math.sin(clock * 1.9) * SWAY * level;
      nod.roll = Math.sin(clock * 1.3 + 1) * SWAY * 0.8 * level;
    },
    /** Falls silent, with the mood it has. */
    stop() {
      say("");
      stress = 0;
      shape(null);
    },
  };
}
export type CrewTalk = ReturnType<typeof createCrewTalk>;
