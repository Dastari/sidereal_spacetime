import { expect, test, vi } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { firstChain } from "@sidereal/sim/factory-floor-demo";
import { stepFloor } from "@sidereal/sim/factory-floor";
import { kitFixture } from "../kit/test-fixture";
import { createFloorLine } from "./floor-line";
import { createMachineService } from "./service";

const SIZES = [
  [1920, 1080],
  [844, 390],
  [390, 844],
  [320, 568],
] as const;

test("opens on the machine, shows the line behind it, and fits each screen", () => {
  for (const [width, height] of SIZES) {
    const floor = firstChain(manufacturingCatalog());
    for (let i = 0; i < 1200; i++) stepFloor(floor);
    const line = createFloorLine(floor, {});
    const [machine] = floor.state.layout.machines;
    const f = kitFixture(width, height);
    const close = vi.fn();
    let there = true;
    const service = createMachineService(
      () =>
        there
          ? { line: line.read(), name: "Iron line", machine: machine.id }
          : undefined,
      close,
    );
    f.ui.draw = () => service.draw(f.ui);
    f.paint();
    const has = (id: string) => f.ui.hits.some((hit) => hit.id === id);
    expect(has("factory-machine-line")).toBe(true);
    for (const { id, rect } of f.ui.hits) {
      expect(rect.x, id).toBeGreaterThanOrEqual(-1);
      expect(rect.x + rect.w, `${id} at ${width}`).toBeLessThanOrEqual(
        width + 1,
      );
    }
    f.click("factory-machine-line");
    f.paint();
    expect(has("factory-machine-line")).toBe(false);
    there = false;
    f.paint();
    expect(close).toHaveBeenCalled();
  }
});
