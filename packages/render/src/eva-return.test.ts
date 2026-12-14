import { afterEach, expect, it, vi } from "vitest";
import { createEvaReturn } from "./eva-return";
const source = {
  instanceId: "owner",
  deckId: "main",
  documentJson: "original",
  furnishingRevision: 1n,
  furnishingsJson: "{}",
};
function launch() {
  vi.useFakeTimers();
  const slot = createEvaReturn<{ dispose: () => void }>();
  const view = { dispose: vi.fn() };
  slot.park(source, view);
  return { slot, view };
}
afterEach(() => vi.useRealTimers());
it("hands the same assembly back once, without a stale timeout disposing it on deck", () => {
  const { slot, view } = launch();
  slot.retainOnly("owner");
  expect(slot.take({ ...source }, "owner")).toBe(view);
  expect(slot.take(source, "owner")).toBeUndefined();
  vi.runAllTimers();
  expect(view.dispose).not.toHaveBeenCalled();
});
it.each([
  { deckId: "upper" },
  { instanceId: "away" },
  { documentJson: "changed" },
  { furnishingsJson: "changed" },
  { furnishingRevision: 2n },
])("discards changed assemblies %#", (patch) => {
  const { slot, view } = launch();
  expect(slot.take({ ...source, ...patch }, "owner")).toBeUndefined();
  expect(slot.take(source, "owner")).toBeUndefined();
  expect(view.dispose).toHaveBeenCalledOnce();
});
it("releases the hidden ship when ownership is lost, the world closes or EVA lasts too long", () => {
  for (const reason of ["ownership", "dispose", "timeout", "visitor"]) {
    const { slot, view } = launch();
    if (reason === "ownership") slot.retainOnly(undefined);
    if (reason === "dispose") slot.clear();
    if (reason === "timeout") vi.advanceTimersByTime(120000);
    if (reason === "visitor")
      expect(slot.take(source, undefined)).toBeUndefined();
    expect(slot.take(source, "owner")).toBeUndefined();
    slot.clear();
    expect(view.dispose).toHaveBeenCalledOnce();
  }
});
