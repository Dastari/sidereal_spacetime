import { expect, it } from "vitest";
import { spacePick } from "./space-pick";
it("selects visible silhouettes in depth order with a pixel allowance for missiles", () => {
  const pick = spacePick({ x: 0, y: 100, z: 0 }, { x: 0, y: -1, z: 0 }, 0.001);
  pick.offer("behind", 0, 110, 0, 2);
  pick.offer("miss", 10, 0, 0, 1);
  expect(pick.id).toBeUndefined();
  pick.offer("planet", 10, -40, 0, 30);
  pick.offer("ship", 1, 0, 0, 5);
  expect(pick.id).toBe("ship");
  pick.offer("missile", 0.65, 10, 0, 0.2);
  expect(pick.id).toBe("missile");
});

it("finds nothing behind the first thing that is drawn there (#916)", () => {
  const at = (seenM: number) => {
    const pick = spacePick(
      { x: 0, y: 100, z: 0 },
      { x: 0, y: -1, z: 0 },
      0.001,
      seenM,
    );
    pick.offer("ship", 0, 0, 0, 5);
    return pick.id;
  };
  expect(at(Infinity)).toBe("ship");
  // Its own hull is what is drawn; a station in front of it hides it.
  expect(at(96)).toBe("ship");
  expect(at(40)).toBeUndefined();
});
