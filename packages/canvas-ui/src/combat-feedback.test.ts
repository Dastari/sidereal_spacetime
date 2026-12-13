import type { CanvasUI } from "./toolkit";
import { describe, expect, it, vi } from "vitest";
import { deathText, hitText, createCombatFeedback } from "./combat-feedback";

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
    const vitals = { downedUntilMicros: 20_000_000n, respawnAboard: "Wren" };
    expect(deathText(vitals, 12_500_000)).toEqual({
      title: "You died",
      countdown: "Respawning aboard Wren in 8 s",
      note: "Your inventory is safe. Nothing was dropped.",
    });
    expect(deathText(vitals, 20_000_001).countdown).toBe(
      "Respawning aboard Wren…",
    );
    expect(
      deathText({ downedUntilMicros: 20_000_000n }, 19_000_000).countdown,
    ).toBe("Respawning in 1 s");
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
