import { expect, it, vi } from "vitest";
import {
  contactLook,
  contactShare,
  drawContactMark,
  drawRoughPlace,
} from "./contact-marks";

const contact = {
  channel: "Pulse",
  hostile: false,
  atWar: false,
  faction: "Unknown",
};
/** Counts what is painted. */
function canvas() {
  const calls: Record<string, number> = {};
  const ctx = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
    get: (own, name: string) =>
      name in own
        ? own[name]
        : () => {
            calls[name] = (calls[name] ?? 0) + 1;
          },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}
it("tells rocks, wrecks, cargo and stations from ships", () => {
  const kind = (channel: string, station = false) =>
    contactLook({ ...contact, channel, station }).kind;
  expect(["Pulse", "EM", "Rock", "Wreck", "Cargo"].map((c) => kind(c))).toEqual(
    ["ship", "ship", "rock", "wreck", "cargo"],
  );
  expect(kind("Thermal", true)).toBe("station");
});
it("goes out with the ping, but not where a receiver still hears it", () => {
  const share = (channel: string, pingS?: number) =>
    contactShare(contactLook({ ...contact, channel, pingS }));
  expect(share("Pulse", 9)).toBe(1);
  expect(share("Pulse", 0.8)).toBeCloseTo(0.5);
  expect(share("Pulse", 0)).toBe(0);
  expect(share("EM", 0)).toBe(1);
  expect(share("Rock")).toBe(1);
});
it("breaks up into blocks, and only fades where movement is not wanted", () => {
  const paint = (calm: boolean, pingS: number) => {
    const { ctx, calls } = canvas();
    const look = contactLook({ ...contact, pingS });
    drawContactMark(ctx, look, { x: 0, y: 0 }, { paper: "#000000", calm });
    return { calls, alpha: ctx.globalAlpha };
  };
  const half = paint(false, 0.8),
    late = paint(false, 0.3);
  expect(half.calls.clip).toBe(1);
  expect(late.calls.rect).toBeLessThan(half.calls.rect!);
  // Its outline lies whole under the blocks.
  expect(half.calls.stroke).toBe(2 * paint(false, 9).calls.stroke!);
  expect(paint(true, 0.8)).toMatchObject({ alpha: 0.5 });
  expect(paint(true, 0.8).calls.clip).toBeUndefined();
  expect(paint(false, 0).calls.stroke).toBeUndefined();
});
it("shows the rough place only where it is larger than the mark", () => {
  const arc = vi.fn();
  const rings = (scale: number) => {
    const { ctx } = canvas();
    Object.assign(ctx, { arc });
    arc.mockClear();
    drawRoughPlace(ctx, { x: 0, y: 0 }, scale, "#ffffff");
    return arc.mock.calls.length;
  };
  expect([rings(4), rings(1)]).toEqual([0, 1]);
});
