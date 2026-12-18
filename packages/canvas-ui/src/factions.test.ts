import { expect, test, vi } from "vitest";
import { createDiplomacy, hostile, type FactionRow } from "./factions";
import type { CanvasUI } from "./toolkit";

const neutral: FactionRow = {
  id: "fed",
  name: "Federation",
  theirs: 0,
  yours: 0,
  theirWar: false,
  yourWar: false,
};
const sentinel = { factionId: "fed", distanceM: 175, x: 175, y: 0 };
const bounds = { x: 15, y: 8, w: 690, h: 420 };
function fixture() {
  const taps = new Map<
    string,
    {
      label: string;
      run: () => void;
      options: Parameters<CanvasUI["button"]>[4];
    }
  >();
  const slider = vi.fn<CanvasUI["slider"]>();
  const text = vi.fn();
  const ui = {
    ctx: new Proxy({}, { get: () => vi.fn() }),
    invalidate: vi.fn(),
    scrollRegion: (_r: unknown, draw: () => void) => draw(),
    text,
    slider,
    bar: vi.fn(),
    panel: vi.fn(),
    paragraph: vi.fn(),
    button(
      id: string,
      label: string,
      _r: unknown,
      run: () => void,
      options: Parameters<CanvasUI["button"]>[4],
    ) {
      taps.set(id, { label, run, options });
    },
  } as unknown as CanvasUI;
  const actions = {
    setWar: vi.fn(),
    setStanding: vi.fn(),
    sentinelWaypoint: vi.fn(),
  };
  const panel = createDiplomacy(ui, actions);
  const draw = (patch: Partial<FactionRow> = {}, pending = false) => {
    taps.clear();
    text.mockClear();
    slider.mockClear();
    panel.draw(
      bounds,
      {
        rows: [
          { ...neutral, id: "ally", name: "Ally" },
          { ...neutral, ...patch },
        ],
        sentinel,
      },
      pending,
    );
    return text.mock.calls.map(([v]) => v);
  };
  return { draw, taps, actions, slider };
}

test("either direction of war and the inclusive −75 boundary independently trigger fire", () => {
  expect(hostile({ ...neutral, yours: -74, theirs: -74 })).toBe(false);
  for (const patch of [
    { yourWar: true },
    { theirWar: true },
    { theirs: -75 },
    { yours: -75 },
  ]) {
    expect(hostile({ ...neutral, ...patch })).toBe(true);
  }
});

test("only the outbound stance can be drafted, and only Apply commits", () => {
  const { draw, taps, actions, slider } = fixture();
  expect(draw({ theirs: 36 })).toContain("+36");
  expect(slider).toHaveBeenCalledTimes(1);
  expect(slider.mock.calls[0][1]).toBe("You → Federation");
  slider.mock.calls[0][4](0.125);
  const messages = draw();
  expect(messages).toContain("Apply to enter hostile standing");
  expect(messages).toContain("Federation · Holding fire");
  expect(actions.setStanding).not.toHaveBeenCalled();
  expect(taps.get("stance-apply-fed")!.options?.confirmation?.accept).toBe(
    "Apply -75",
  );
  taps.get("stance-apply-fed")!.run();
  expect(actions.setStanding).toHaveBeenCalledExactlyOnceWith("fed", -75);
  expect(actions.setWar).not.toHaveBeenCalled();
});

test("server updates and faction switches invalidate a stale draft", () => {
  const { draw, taps, slider } = fixture();
  draw();
  slider.mock.calls[0][4](1);
  draw({ yours: 17 });
  expect(slider.mock.calls[0][5]).toBe("+17");
  slider.mock.calls[0][4](0);
  taps.get("faction-ally")!.run();
  draw();
  expect(taps.get("stance-apply-ally")!.options?.disabled).toBe(true);
  expect(slider.mock.calls[0][5]).toBe("0");
});

test("war requires a separate confirmation and ceasefire never clears hostile standings", () => {
  const { draw, taps, actions } = fixture();
  draw();
  const request = taps.get("declare-fed")!;
  expect(request.options?.confirmation?.accept).toBe("Declare war");
  request.run();
  expect(actions.setWar).toHaveBeenCalledWith("fed", true);
  const messages = draw({ yourWar: true, theirs: -75 });
  expect(messages).toContain("Hostile even after a ceasefire");
  taps.get("cease-fed")!.run();
  expect(actions.setWar).toHaveBeenLastCalledWith("fed", false);
  expect(actions.setStanding).not.toHaveBeenCalled();
  expect(draw({ theirWar: true })).toContain("Federation · Will fire in range");
});

test("live Sentinel range follows its own faction while viewing another", () => {
  const { draw, taps, actions, slider } = fixture();
  draw();
  taps.get("faction-ally")!.run();
  const labels = draw({ theirWar: true });
  expect(labels).toContain("Sentinel · 175 m");
  expect(labels).toContain("Federation · Will fire in range");
  taps.get("sentinel-waypoint")!.run();
  expect(actions.sentinelWaypoint).toHaveBeenCalledOnce();
  draw({}, true);
  expect(slider.mock.calls[0][6]?.disabled).toBe(true);
  expect(taps.get("sentinel-waypoint")!.options?.disabled).toBe(true);
  expect(taps.get("declare-ally")!.options?.disabled).toBe(true);
});
