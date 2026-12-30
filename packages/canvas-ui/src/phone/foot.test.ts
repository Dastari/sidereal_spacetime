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

it("names the target of a bare action and keeps complete prompts intact", () => {
  expect(useLabel("Open", "Locker")).toBe("Open LOCKER");
  expect(useLabel("Take the helm", "Pilot chair")).toBe("Take the helm");
  expect(useLabel("Talk with AISHA", "Aisha Masuda")).toBe("Talk with AISHA");
  expect(useLabel("Buy PISTOL, 600 cr", "Display island")).toBe(
    "Buy PISTOL, 600 cr",
  );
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
