import { expect, it } from "vitest";
import { drawSkillNote } from "./ability-bar";
import { kitFixture } from "./kit/test-fixture";

it("keeps the line of a running skill on a narrow screen", () => {
  const { ui, paint } = kitFixture(390, 780);
  const boxes: { x: number; w: number }[] = [];
  ui.draw = () => {
    boxes.push(drawSkillNote(ui, 12, 600, "Short"));
    boxes.push(drawSkillNote(ui, 12, 600, "wearing out ".repeat(20)));
  };
  paint();
  expect(boxes[0]!.w).toBeLessThan(120);
  expect(boxes[1]!.x + boxes[1]!.w).toBeLessThanOrEqual(390 - 12);
});
