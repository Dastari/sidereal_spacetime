import { expect, it, vi } from "vitest";
import { createEquipmentSounds } from "./equipment-sound";
import type { SoundState } from "@sidereal/render/game-sound";
it("follows the actual receiver, ramps only after breath is held, and never wakes on disconnect", () => {
  const play = vi.fn(),
    eq = createEquipmentSounds(play);
  const read = (air: number) => {
    eq.moment([{ name: "low-air", strength: air }], true);
    const loops: NonNullable<SoundState["loops"]>[number][] = [];
    eq.add(loops, [], true, true);
    return loops;
  };
  expect(read(0.26)).toEqual([]);
  const held = read(0.28),
    critical = read(1);
  expect(critical.map((v) => v.kind)).toEqual(["mask-breath", "pulse"]);
  for (let i = 0; i < 2; i++) {
    expect(critical[i].level!).toBeGreaterThan(held[i].level!);
    expect(critical[i].rate!).toBeGreaterThan(held[i].rate!);
  }
  const down = [{ name: "blackout" as const, strength: 0.62 }];
  eq.moment(down, true);
  eq.moment(down, true);
  eq.moment(undefined, false);
  eq.moment(down, true);
  eq.moment([], true);
  const vision = [{ name: "night-vision" as const, strength: 1 }];
  eq.moment(vision, true);
  eq.moment(vision, true);
  eq.moment([], true);
  for (const active of [false, true, true])
    eq.moment([{ name: "interference", strength: 0.75 }], active);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "fade-out",
    "come-round",
    "vision-on",
    "vision-off",
    "static-burst",
  ]);
});
