import { expect, it, vi } from "vitest";
import { createFirstFrameGate } from "./first-frame-gate";

it("opens at once when everything is ready", () => {
  const gate = createFirstFrameGate({ isReady: () => true, meshes: [] });
  expect(gate.open(0)).toBe(true);
});
it("waits for a part, but not for ever, and names it", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const part = { name: "arena-board", subMeshes: [{}], isReady: () => false };
  const gate = createFirstFrameGate(
    { isReady: () => false, meshes: [part, part] as never },
    1000,
  );
  expect(gate.open(50_000)).toBe(false);
  expect(gate.open(50_999)).toBe(false);
  expect(warn).not.toHaveBeenCalled();
  expect(gate.open(51_000)).toBe(true);
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/: arena-board$/));
  warn.mockRestore();
});
