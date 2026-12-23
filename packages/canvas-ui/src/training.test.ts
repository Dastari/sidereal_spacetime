import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createTrainingSettings, type TrainingState } from "./training";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const base: TrainingState = {
  kit: [
    { id: "carbine", label: "Carbine" },
    { id: "scanner", label: "Scanner" },
  ],
  outfits: [
    { id: "base", group: "Uniforms", label: "Original" },
    ...Array.from({ length: 24 }, (_, i) => ({
      id: `set-${i}`,
      group: i < 12 ? "Epic armour" : "Legendary armour",
      label: `Set ${i}`,
    })),
  ],
  lanes: ["Range", "Ramps", "Factory"],
  lane: "Range",
  rate: 1,
  selected: "carbine",
  worn: "base",
  combat: false,
  crouch: false,
  feedback: "",
  status: "",
  nearby: "",
  targets: [],
};
function open(patch: Partial<TrainingState> = {}) {
  const f = kitFixture(420, 900);
  const choose = vi.fn();
  const draw = createTrainingSettings(f.ui, choose);
  let state = { ...base, ...patch };
  f.ui.modal = true;
  f.ui.draw = () => void draw({ x: 20, y: 20, w: 320 }, state);
  f.paint();
  const set = (next: Partial<TrainingState>) => {
    state = { ...state, ...next };
    f.paint();
  };
  return { f, choose, set };
}

it("finds any outfit by its name or its group", () => {
  const { f, choose } = open();
  f.click("practice-outfit");
  f.type("legendary");
  expect(f.has("practice-outfit-list-row-set-12")).toBe(true);
  expect(f.has("practice-outfit-list-row-set-3")).toBe(false);
  for (let i = 0; i < 9; i++) f.key("Backspace");
  f.type("set 23");
  f.key("Enter");
  expect(choose).toHaveBeenLastCalledWith("wear", "set-23");
});
it("moves the visor only on a helmet that has one", () => {
  const { f, choose, set } = open();
  expect(f.find("practice-visor").disabled).toBe(true);
  set({ visor: false });
  expect(f.find("practice-visor").a11y?.checked).toBe(false);
  f.click("practice-visor");
  expect(choose).toHaveBeenLastCalledWith("visor");
  set({ visor: true });
  expect(f.find("practice-visor").a11y?.checked).toBe(true);
  expect(f.has("practice-light")).toBe(false);
  set({ flashlight: false });
  f.click("practice-light");
  expect(choose).toHaveBeenLastCalledWith("flashlight");
  f.click("practice-speed-0.5");
  expect(choose).toHaveBeenLastCalledWith("speed", "0.5");
  f.click("practice-reset");
  expect(choose).toHaveBeenLastCalledWith("reset");
});
it("shows the factory controls in the factory only", () => {
  const { f, choose } = open({
    lane: "Factory",
    factory: { speed: 1, powered: true, shut: true, made: "" },
  });
  expect(f.has("practice-outfit")).toBe(false);
  expect(f.find("factory-power").a11y?.checked).toBe(true);
  expect(f.find("factory-store").a11y?.checked).toBe(false);
  f.click("factory-speed-4");
  f.click("factory-power");
  f.click("factory-restart");
  expect(choose.mock.calls).toEqual([
    ["factory-speed", "4"],
    ["factory-power"],
    ["factory-restart"],
  ]);
});
