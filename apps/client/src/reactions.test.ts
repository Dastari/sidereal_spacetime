import { expect, it } from "vitest";
import { plainLine, reactionWarning } from "./reactions";

const db = (...rows: object[]) =>
  ({ ownReactions: { iter: () => rows } }) as unknown as Parameters<
    typeof reactionWarning
  >[0];
const row = (lineMs: number, more = {}) => ({
  id: "raised-weapon",
  text: "Put it away",
  tone: "warning",
  lineMs,
  untilMs: lineMs + 8_000,
  ...more,
});

it("counts down on the server's clock and shows the newest line", () => {
  expect(reactionWarning(db())).toBeUndefined();
  // Another century: only what the server sent counts.
  const at = 4e12,
    said = reactionWarning(db(row(at)))!;
  expect(said).toMatchObject({ who: "Common Watch", ofMs: 8_000 });
  expect(said.leftMs).toBeGreaterThan(7_900);
  const calm = row(at + 5_000, { untilMs: 0, tone: "calm", text: "Thanks" });
  // Nothing covers a countdown that still runs.
  expect(reactionWarning(db(row(at), calm))!.text).toBe("Put it away");
  expect(reactionWarning(db({ ...calm, speakerKind: "house" }))?.who).toBe(
    "Port crew",
  );
  expect(reactionWarning(db(calm))).toEqual({
    who: "Common Watch",
    text: "Thanks",
    tone: "calm",
  });
  // The clock ran on: this one is over.
  reactionWarning(db(row(at + 60_000)));
  expect(reactionWarning(db(row(at)))).toBeUndefined();
});
it("shows a link as plain words, and never fails on a text", () => {
  expect(plainLine("Bring {money:credits:600} and {item:pistol|a gun}")).toBe(
    "Bring 600 cr and a gun",
  );
  expect(plainLine("odd } text")).toBe("odd } text");
});
