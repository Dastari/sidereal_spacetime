import { expect, it, vi } from "vitest";
import {
  fixtureActions,
  states,
} from "../../../../scripts/game-ui-review/fixtures";
import { evaMeters, roundedHealth } from "../eva-reserves";
import type { GameUIState } from "../index";
import { createPlayerControls } from "../input/controls";
import { onPicture } from "../kit/display/hud";
import { kitFixture } from "../kit/test-fixture";
import { foot, useLabel } from "./foot";
import type { Play } from "./play";

it("uppercases the compact thumb prompt and keeps units intact", () => {
  expect(useLabel({ label: "Open", object: "Locker" })).toBe("OPEN LOCKER");
  expect(useLabel({ label: "Take the helm" })).toBe("TAKE THE HELM");
  expect(useLabel({ label: "Talk", object: "Aisha" })).toBe("TALK AISHA");
  expect(
    useLabel({ label: "Buy", object: "5.7 mm Pistol", detail: "· 600 cr" }),
  ).toBe("BUY 5.7 mm PISTOL · 600 cr");
});

it("rounds phone health with the same rule as the desktop HUD", () => {
  for (const vitals of [
    { health: 45.2, maxHealth: 100, state: "active" as const },
    { health: 108.4, maxHealth: 108.4, state: "active" as const },
    { health: 99.01, maxHealth: 100, state: "active" as const },
  ]) {
    const f = kitFixture(390, 844);
    const words: string[] = [];
    const state: GameUIState = {
      ...states.eva!,
      eva: undefined,
      interior: true,
      vitals: { ...states.eva!.vitals!, ...vitals },
    };
    const controls = createPlayerControls();
    const actions = fixtureActions(
      () => state,
      () => {},
      () => {},
    );
    const p = {
      ui: f.ui,
      controls,
      state,
      actions,
      menu: vi.fn(),
      map: vi.fn(),
      say: () => false,
    } as unknown as Play;
    f.ui.ctx.fillText = (text: string) => void words.push(text);
    f.ui.draw = () => {
      words.length = 0;
      onPicture(f.ui, undefined, () => foot(p));
    };
    f.paint();
    const [desktopHealth] = evaMeters(undefined, vitals);
    const expected = String(roundedHealth(vitals)!.current);
    expect(expected).toBe(String(desktopHealth!.current));
    expect(words).toContain(expected);
    expect(words).not.toContain(String(vitals.health));
  }
});
