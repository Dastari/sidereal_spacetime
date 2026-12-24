import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { crewFaceFrames } from "./crew-study-face";
import { CREW_MOODS, createCrewTalk, talkSeconds, visemeOf } from "./crew-talk";

const talking = () => {
  const face = { setExpression: vi.fn(), setViseme: vi.fn() };
  return { face, talk: createCrewTalk(face) };
};

it("knows only shapes and expressions that the faces have", () => {
  const atlas = JSON.parse(
    readFileSync(
      new URL(
        "../../../../assets/runtime/crew/study-v2-r003/face/face-m_classic.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const letter of "The quick brown fox jumps over a lazy dog, maybe. 42!") {
    const shape = visemeOf(letter);
    if (shape) expect(atlas.visemes).toHaveProperty(shape);
  }
  for (const expression of Object.values(CREW_MOODS))
    if (expression) {
      const frames = crewFaceFrames(atlas, { expression });
      expect(frames).not.toEqual(crewFaceFrames(atlas, {}));
      // Every part of it is drawn in the atlas.
      for (const [layer, frame] of Object.entries(frames))
        expect(atlas.frames[layer], `${expression} ${layer}`).toContain(frame);
    }
});

it("opens the mouth while the letters come, and closes it after the last", () => {
  const { face, talk } = talking(),
    text = "Hello there! Come in.";
  talk.say(text);
  let seconds = 0,
    before = 0;
  while (talk.busy && seconds < 10) {
    talk.step(1 / 60);
    seconds += 1 / 60;
    expect(talk.shown).toBeGreaterThanOrEqual(before);
    before = talk.shown;
  }
  expect(talk.shown).toBe(text.length);
  expect(seconds).toBeCloseTo(talkSeconds(text), 1);
  const shapes = face.setViseme.mock.calls.map(([id]) => id);
  expect(new Set(shapes).size).toBeGreaterThan(3);
  expect(shapes.at(-1)).toBeNull();
  // No faster than an eye can follow.
  expect(shapes.length / seconds).toBeLessThan(14);
});

it("says the same at every frame rate", () => {
  for (const dt of [1 / 170, 1 / 60, 1 / 15]) {
    const { talk } = talking();
    talk.say("One, two. Three and four and five.");
    for (let t = 0; t < 1 - 1e-6; t += dt) talk.step(dt);
    expect(talk.shown).toBeGreaterThanOrEqual(11);
    expect(talk.shown).toBeLessThanOrEqual(15);
  }
});

it("moves the head a little while it speaks and rests after", () => {
  const { talk } = talking();
  talk.say("Every seal tested. By me. Outside.");
  let most = 0;
  for (let i = 0; i < 90; i++) {
    talk.step(1 / 60);
    most = Math.max(most, talk.nod.pitch);
    expect(Math.abs(talk.nod.yaw)).toBeLessThan(0.05);
  }
  expect(most).toBeGreaterThan(0.03);
  expect(most).toBeLessThan(0.1);
  for (let i = 0; i < 240; i++) talk.step(1 / 60);
  expect(Math.abs(talk.nod.pitch) + Math.abs(talk.nod.yaw)).toBeLessThan(0.002);
});

it("shows a mood until the next, and all of the text at once without motion", () => {
  const { face, talk } = talking();
  talk.setMood("alarmed");
  talk.setMood("alarmed");
  expect(face.setExpression.mock.calls).toEqual([["scared"]]);
  talk.say("Put that away!");
  talk.step(1 / 60, true);
  expect(talk.busy).toBe(false);
  expect(talk.nod).toEqual({ yaw: 0, pitch: 0, roll: 0 });
  expect(face.setViseme).not.toHaveBeenCalled();
  talk.setMood("neutral");
  expect(face.setExpression).toHaveBeenLastCalledWith(null);
});

it("follows letters that somebody else reveals", () => {
  const { talk } = talking();
  talk.say("Hello there");
  talk.letters(5);
  talk.step(0);
  expect(talk.shown).toBe(5);
  talk.stop();
  expect(talk.busy).toBe(false);
});
