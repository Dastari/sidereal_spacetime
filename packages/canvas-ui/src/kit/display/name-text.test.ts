import { expect, test } from "vitest";
import { nameText } from "./text";

test("a name is shown in capitals, a unit after a number stays", () => {
  expect(nameText("EVA jetpack")).toBe("EVA JETPACK");
  expect(nameText("5.7 mm rifle magazine")).toBe("5.7 mm RIFLE MAGAZINE");
  expect(nameText("Frost · 12 km")).toBe("FROST · 12 km");
  expect(nameText("Cordon helmet Mk 2")).toBe("CORDON HELMET MK\u00a02");
  expect(nameText("jörg o'neill")).toBe("JÖRG O'NEILL");
});
