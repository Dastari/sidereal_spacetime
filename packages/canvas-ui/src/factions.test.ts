import { afterEach, expect, test, vi } from "vitest";
import { createDiplomacy, hostile, type FactionRow } from "./factions";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const neutral: FactionRow = {
  id: "fed",
  name: "Orion Crest",
  theirs: 0,
  yours: 0,
  theirWar: false,
  yourWar: false,
};
const sentinel = { factionId: "fed", distanceM: 175, x: 175, y: 0 };
function fixture(width = 740) {
  const f = kitFixture(width, 700);
  const text = vi.spyOn(f.ui, "text");
  const actions = {
    setWar: vi.fn(),
    setStanding: vi.fn(),
    sentinelWaypoint: vi.fn(),
  };
  const panel = createDiplomacy(f.ui, actions);
  let patch: Partial<FactionRow> = {},
    pending = false;
  f.ui.draw = () => {
    text.mockClear();
    panel.draw(
      { x: 15, y: 8, w: width - 30, h: 680 },
      {
        rows: [
          { ...neutral, id: "ally", name: "Ally" },
          { ...neutral, ...patch },
        ],
        sentinel,
      },
      pending,
    );
  };
  const draw = (next: Partial<FactionRow> = {}, waiting = false) => {
    patch = next;
    pending = waiting;
    f.paint();
    return text.mock.calls.map(([v]) => v);
  };
  draw();
  /** Press the slider at a stance. */
  const lean = (value: number, id = "stance-fed") => {
    const { x, y, w, h } = f.find(id).rect;
    f.clickAt(x + 8 + ((w - 16) * (value + 100)) / 200, y + h / 2);
  };
  return {
    ...f,
    draw,
    lean,
    actions,
    stance: (id = "stance-fed") => f.find(id).a11y!.valueText,
  };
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
  const f = fixture();
  expect(f.draw({ theirs: 36 })).toContain("+36");
  expect(f.has("stance-fed")).toBe(true);
  f.lean(-75);
  const messages = f.draw({ theirs: 36 });
  expect(f.stance()).toBe("−75");
  expect(messages).toContain("Apply to enter hostile standing");
  expect(messages).toContain("Orion Crest · Holding fire");
  f.click("stance-apply-fed");
  expect(f.actions.setStanding).not.toHaveBeenCalled();
  expect(f.find("dialog-accept").label).toBe("Apply −75");
  f.click("dialog-accept");
  expect(f.actions.setStanding).toHaveBeenCalledExactlyOnceWith("fed", -75);
  expect(f.actions.setWar).not.toHaveBeenCalled();
});

test.each([740, 360])(
  "server updates and faction switches invalidate a stale draft at %i px",
  (width) => {
    const f = fixture(width);
    f.lean(100);
    expect(f.stance()).toBe("+100");
    f.draw({ yours: 17 });
    expect(f.stance()).toBe("+17");
    f.lean(-100);
    f.click("faction-ally");
    expect(f.find("stance-apply-ally").disabled).toBe(true);
    expect(f.stance("stance-ally")).toBe("0");
  },
);

test("war requires a separate confirmation and ceasefire never clears hostile standings", () => {
  const f = fixture();
  f.click("declare-fed");
  expect(f.actions.setWar).not.toHaveBeenCalled();
  expect(f.find("dialog-accept").label).toBe("Declare war");
  f.click("dialog-accept");
  expect(f.actions.setWar).toHaveBeenCalledWith("fed", true);
  const messages = f.draw({ yourWar: true, theirs: -75 });
  expect(messages).toContain("Hostile even after a ceasefire");
  f.click("cease-fed");
  expect(f.actions.setWar).toHaveBeenLastCalledWith("fed", false);
  expect(f.actions.setStanding).not.toHaveBeenCalled();
  expect(f.draw({ theirWar: true })).toContain(
    "Orion Crest · Will fire in range",
  );
});

test("live Sentinel range follows its own faction while viewing another", () => {
  const f = fixture();
  f.click("faction-ally");
  const labels = f.draw({ theirWar: true });
  expect(labels).toContain("175 m");
  expect(labels).toContain("Orion Crest · Will fire in range");
  f.click("sentinel-waypoint");
  expect(f.actions.sentinelWaypoint).toHaveBeenCalledOnce();
  f.draw({}, true);
  for (const id of ["stance-ally", "sentinel-waypoint", "declare-ally"])
    expect(f.find(id).disabled, id).toBe(true);
});
