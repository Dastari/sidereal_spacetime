import { expect, it, vi } from "vitest";
import { ABILITIES, TALENTS } from "@sidereal/content/progression";
import { soundOnSuccess } from "./skill-audio";
it("answers the acting player once per accepted skill, never on refusal or after they leave", async () => {
  const audio = { prepare: vi.fn(), play: vi.fn() };
  const send = vi.fn(async () => {});
  // The final skills and the links (#1465) get theirs with the sound work that follows them.
  const silent = new Set(
      TALENTS.filter((n) => n.final || n.joins).map((n) => n.id),
    ),
    loud = ABILITIES.map((a) => a.id).filter((id) => !silent.has(id));
  for (const id of [...loud, "strip-it"]) {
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
