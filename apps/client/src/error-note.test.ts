import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createErrorNote,
  ERROR_LEAST_MS,
  ERROR_NOTE_MS,
  playerWords,
} from "./error-note";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("goes when the same thing works, and by itself after a while (#1589)", () => {
  let shown = "",
    offline = false;
  const note = createErrorNote(
    (text) => (shown = text),
    () => offline,
  );
  note.say("No berth is free", "autopilot");
  note.worked("move");
  note.again("fire");
  vi.advanceTimersByTime(ERROR_LEAST_MS);
  expect(shown).toBe("No berth is free");
  note.again("autopilot");
  expect(shown).toBe("");

  // What works a moment later still leaves time to read it.
  note.say("Take the helm first", "move");
  note.worked("move");
  vi.advanceTimersByTime(ERROR_LEAST_MS - 1);
  expect(shown).not.toBe("");
  vi.advanceTimersByTime(1);
  expect(shown).toBe("");

  note.say("The crate is full");
  vi.advanceTimersByTime(ERROR_NOTE_MS - 1);
  expect(shown).toBe("The crate is full");
  vi.advanceTimersByTime(1);
  expect(shown).toBe("");

  offline = true;
  note.say("Connection lost.");
  vi.advanceTimersByTime(60_000);
  expect(shown).toBe("Connection lost.");
});

it("tells a player what to do, not what the program calls it", () => {
  expect(playerWords("SenderError: Your ship can fly.")).toBe(
    "Your ship can fly.",
  );
  expect(playerWords("Choose the crates to release")).toContain("release");
  expect(playerWords("SenderError: Current input lease required")).toContain(
    "another window",
  );
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(playerWords("SenderError: Suit revision conflict")).toContain(
    "Try again",
  );
  expect(log).toHaveBeenCalledWith("Suit revision conflict");
  log.mockRestore();
});
