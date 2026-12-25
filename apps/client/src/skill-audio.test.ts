import { expect, it, vi } from "vitest";
import { ABILITIES } from "@sidereal/content/progression";
import { soundOnSuccess } from "./skill-audio";
it("answers the acting player once per accepted skill, never on refusal or after they leave", async () => {
  const audio = { prepare: vi.fn(), play: vi.fn() };
  const send = vi.fn(async () => {});
  for (const id of [...ABILITIES.map((a) => a.id), "strip-it"]) {
    audio.play.mockClear();
    await soundOnSuccess(audio, id, send, () => true);
    expect(audio.play, id).toHaveBeenCalledTimes(1);
    expect(audio.play.mock.calls[0]?.[2]).toBe(0);
  }
  audio.play.mockClear();
  await expect(
    soundOnSuccess(
      audio,
      "throw-medkit",
      async () => {
        throw Error("blocked");
      },
      () => true,
    ),
  ).rejects.toThrow("blocked");
  await soundOnSuccess(audio, "cover-me", send, () => false);
  await soundOnSuccess(audio, "other", send, () => true);
  expect(audio.play).not.toHaveBeenCalled();
});
