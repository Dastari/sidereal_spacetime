import type { CanvasUI } from "./toolkit";
import { describe, expect, it, vi } from "vitest";
import {
  carriedRefills,
  combatSupplyLine,
  deathText,
  hitText,
  createCombatFeedback,
} from "./combat-feedback";
import { kitFixture } from "./kit/test-fixture";

const hit = {
  shotSequence: 3n,
  damage: 12,
  kind: "object",
  label: "Computer core",
  targetState: "damaged",
  targetHp: 31.5,
  targetMaxHp: 80,
};

describe("combat hit feedback", () => {
  it("shows the owner the damage, the component and its live hp", () => {
    expect(hitText(hit)).toBe("-12  Computer core · Damaged 32/80");
  });
  it("shows only the damage dealt when the state is not disclosed", () => {
    expect(
      hitText({ ...hit, targetState: "", targetHp: 0, targetMaxHp: 0 }),
    ).toBe("-12  Computer core");
  });
  it("reports armour that absorbed the shot and a killed crewmate", () => {
    expect(
      hitText({
        ...hit,
        damage: 0,
        targetState: "pristine",
        targetHp: 650,
        targetMaxHp: 650,
        label: "Fusion reactor",
      }),
    ).toBe("No damage  Fusion reactor · Pristine 650/650");
    expect(
      hitText({
        ...hit,
        kind: "character",
        label: "Crewmate",
        targetState: "dead",
        targetMaxHp: 0,
        damage: 10,
      }),
    ).toBe("-10  Crewmate killed");
  });
  it("counts the death screen down to the automatic respawn aboard the own ship", () => {
    const vitals = { downedUntilMicros: 20_000_000n, respawnAt: "aboard Wren" };
    expect(deathText(vitals, 12_500_000)).toEqual({
      title: "You died",
      countdown: "You wake up in 8 s aboard Wren",
      note: "Your inventory is safe. Nothing was dropped.",
    });
    expect(deathText(vitals, 20_000_001).countdown).toBe(
      "You wake up aboard Wren…",
    );
    expect(
      deathText({ downedUntilMicros: 20_000_000n }, 19_000_000).countdown,
    ).toBe("You wake up in 1 s");
  });
  it("offers the beacon of a friend on the death screen, and the way back", () => {
    const kit = kitFixture(960, 540),
      comeBackAt = vi.fn(),
      state = {
        connected: true,
        vitals: {
          ...{ health: 0, maxHealth: 100, state: "dead", hitSequence: 1n },
          ...{ lastHitDamage: 5, downedUntilMicros: 8_000_000n },
          beacon: { id: "b", name: "Mio", chosen: false },
        },
      };
    const draw = createCombatFeedback(
      () => 0,
      () => 0,
    );
    kit.ui.draw = () =>
      draw(
        ...([kit.ui, 960, 540, state, () => {}, 1, 1] as const),
        ...([undefined, undefined, comeBackAt] as const),
      );
    kit.paint();
    kit.click("come-back-at-beacon");
    expect(comeBackAt).toHaveBeenLastCalledWith("b", true);
    state.vitals.beacon.chosen = true;
    kit.paint();
    kit.click("come-back-at-beacon");
    expect(comeBackAt).toHaveBeenLastCalledWith("b", false);
    expect(deathText(state.vitals, 0).countdown).toMatch(/beacon of MIO/);
  });
  it("holds the beacon and the tow on one death screen, each with its own key", () => {
    const kit = kitFixture(960, 540),
      callTow = vi.fn(),
      comeBackAt = vi.fn(),
      state = {
        connected: true,
        rescue: { suit: false, tow: "offer" as const },
        vitals: {
          ...{ health: 0, maxHealth: 100, state: "dead", hitSequence: 1n },
          ...{ lastHitDamage: 5, downedUntilMicros: 8_000_000n },
          beacon: { id: "b", name: "Mio", chosen: false },
        },
      };
    const draw = createCombatFeedback(
      () => 0,
      () => 0,
    );
    kit.ui.draw = () =>
      draw(
        ...([kit.ui, 960, 540, state, () => {}, 1, 1] as const),
        ...([undefined, callTow, comeBackAt] as const),
      );
    kit.paint();
    const beacon = kit.find("come-back-at-beacon").rect,
      tow = kit.find("rescue-tow").rect;
    expect(tow.y).toBeGreaterThan(beacon.y + beacon.h);
    kit.click("rescue-tow");
    expect(callTow).toHaveBeenCalledOnce();
    expect(comeBackAt).not.toHaveBeenCalled();
    kit.click("come-back-at-beacon");
    expect(comeBackAt).toHaveBeenCalledWith("b", true);
  });
});

it("displays only a newly accepted impact and preserves the underlying pointer target", () => {
  const messages: string[] = [];
  const ctx = new Proxy({}, { get: () => () => {} });
  const ui = {
    ctx,
    panels: [],
    text: (msg: string) => messages.push(msg),
  } as unknown as CanvasUI;
  vi.stubGlobal("requestAnimationFrame", () => 1);
  try {
    let now = 100;
    const draw = createCombatFeedback(() => now);
    const state = {
      connected: true,
      combat: { lastHit: { ...hit } },
      reducedMotion: true,
    };
    draw(ui, 640, 480, state, () => {});
    expect(messages).toEqual([]);
    state.combat.lastHit.shotSequence++;
    draw(ui, 640, 480, state, () => {});
    expect(messages).toEqual([hitText(hit)]);
    expect(ui.panels).toHaveLength(0);
    now = 2400;
    draw(ui, 640, 480, state, () => {});
    expect(messages).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("flashes red for a blow, but not four times a second while the air is bad", () => {
  let flashes = 0;
  const alphas: number[] = [];
  const said: string[] = [];
  const rawCtx: Record<string, unknown> = { globalAlpha: 0.5 };
  const ui = {
    ctx: new Proxy(rawCtx, {
      get: (target, name) =>
        name === "globalAlpha"
          ? target.globalAlpha
          : name === "createRadialGradient"
            ? () => (flashes++, { addColorStop() {} })
            : name === "fillRect"
              ? () => alphas.push(Number(target.globalAlpha))
              : name === "restore"
                ? () => {
                    target.globalAlpha = 0.5;
                  }
                : () => {},
      set: (target, name, value) => {
        target[String(name)] = value;
        return true;
      },
    }),
    panels: [],
    measureWidth: () => 10,
    text: (msg: string) => said.push(msg),
  } as unknown as CanvasUI;
  vi.stubGlobal("requestAnimationFrame", () => 1);
  try {
    const draw = createCombatFeedback(
        () => 100,
        () => 5_000_000,
      ),
      state = (hitSequence: bigint, due: bigint) => ({
        connected: true,
        vitals: {
          ...{ health: 60, maxHealth: 100, state: "active", hitSequence },
          ...{ lastHitDamage: 4, downedUntilMicros: 0n },
        },
        suitWarning: { danger: true, due },
      });
    draw(ui, 640, 480, state(1n, 0n), () => {});
    draw(ui, 640, 480, state(2n, 5_250_000n), () => {});
    expect([flashes, said]).toEqual([0, ["-4 health"]]);
    // Shot while the breath is still held: that is a blow like any other.
    draw(ui, 640, 480, state(3n, 9_000_000n), () => {});
    expect(flashes).toBe(1);
    // Hurt overlay multiplies prior globalAlpha rather than overwriting it.
    expect(alphas.at(-1)).toBeCloseTo(0.5 * 0.55, 6);
    // Repeated paints during the same flash reuse the cached full-screen gradient.
    draw(ui, 640, 480, state(3n, 9_000_000n), () => {});
    expect(flashes).toBe(1);
    // Resizing rebuilds the cached gradient for the new dimensions.
    draw(ui, 800, 600, state(3n, 9_000_000n), () => {});
    expect(flashes).toBe(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows the damage dealt above the panels at the weapon", () => {
  const at: number[] = [];
  const ui = {
    ctx: new Proxy({}, { get: () => () => {} }),
    panels: [],
    text: (_: string, __: number, y: number) => at.push(y),
  } as unknown as CanvasUI;
  vi.stubGlobal("requestAnimationFrame", () => 1);
  try {
    for (const top of [430, 385]) {
      const draw = createCombatFeedback(() => 100);
      const state = {
        connected: true,
        combat: { lastHit: { ...hit } },
        reducedMotion: true,
      };
      draw(ui, 390, 844, state, () => {}, 614, top);
      state.combat.lastHit.shotSequence++;
      draw(ui, 390, 844, state, () => {}, 614, top);
    }
    expect(at[0] - at[1]).toBe(45);
    expect(at[1]).toBeLessThan(385);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("only counts compatible carried spares and hides fractional magazine energy", () => {
  const inventory = {
    containers: [
      { id: "pocket", carried: true },
      { id: "locker", carried: false },
    ],
    items: [
      { definitionId: "ammo-mag-sidearm", containerId: "pocket", quantity: 2 },
      { definitionId: "ammo-mag-sidearm", containerId: "locker", quantity: 3 },
      { definitionId: "power-cell", containerId: "locker", quantity: 9 },
    ],
  } as import("./inventory").InventoryState;
  expect(carriedRefills("compact-pistol", inventory)).toBe(2);
  expect(carriedRefills("beam-rifle", inventory)).toBe(0);
  expect(carriedRefills("baton", inventory)).toBeUndefined();
  const current = combatSupplyLine(
    { definitionId: "compact-pistol", energy: 4, capacity: 100, shotCost: 8 },
    inventory,
  );
  expect(current.text).toBe("0 / 12 rounds · 2 spare · R reload");
  expect(current.ratio).toBe(0);
  expect(current.empty).toBe(true);
  expect(
    combatSupplyLine({
      ...{ definitionId: "compact-pistol", energy: 4, capacity: 100 },
      ...{ shotCost: 8, kept: 50, spares: 0 },
    }).text,
  ).toBe("0 / 12 rounds · 6 kept · R reload");
  // The server has the gun full already: the line counts the rounds that are in.
  const half = combatSupplyLine(
    {
      ...{ definitionId: "compact-pistol", energy: 100, capacity: 100 },
      ...{ shotCost: 8, spares: 0 },
      reload: { from: 4, startedAt: 1000, until: 2000, canStop: true },
    },
    undefined,
    1500,
  );
  expect(half.text).toBe("6 / 12 rounds · Reloading… · R stop");
  expect(half.reloading).toBe(true);
  const cell = combatSupplyLine(
    { definitionId: "beam-rifle", energy: 138, capacity: 150, shotCost: 12 },
    inventory,
  );
  expect(cell.text).toBe("Battery 138 / 150 · No spares");
});
