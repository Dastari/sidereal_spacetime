import { expect, test } from "vitest";
import { actionLabel, actionParts, actionSpoken, nameText } from "./text";

test("a name is shown in capitals, a unit after a number stays", () => {
  expect(nameText("EVA jetpack")).toBe("EVA JETPACK");
  expect(nameText("5.7 mm rifle magazine")).toBe("5.7 mm RIFLE MAGAZINE");
  expect(nameText("Frost · 12 km")).toBe("FROST · 12 km");
  expect(nameText("Cordon helmet Mk 2")).toBe("CORDON HELMET MK\u00a02");
  expect(nameText("jörg o'neill")).toBe("JÖRG O'NEILL");
  expect(nameText("600 cr · 12 s · 15 min · 2.2 m")).toBe(
    "600 cr · 12 s · 15 min · 2.2 m",
  );
});

test("an action hides its object when the heading already names it, and keeps other targets and spoken words", () => {
  const open = { label: "Open", object: "Gun locker" };
  expect(actionParts(open)).toEqual({ verb: "OPEN", object: "GUN LOCKER" });
  expect(actionParts(open, "Gun locker")).toEqual({
    verb: "OPEN",
    object: undefined,
  });
  expect(actionLabel(open, "Gun locker")).toBe("OPEN");
  expect(actionLabel(open)).toBe("OPEN GUN LOCKER");
  expect(actionSpoken(open)).toBe("Open gun locker");

  // Size classes and stack counts refer to the same thing.
  expect(actionLabel({ label: "Sleep", object: "Bunk" }, "Bunk MD")).toBe(
    "SLEEP",
  );

  // Another object than the heading stays, with units preserved.
  const take = { label: "Take", object: "5.7 mm rifle" };
  expect(actionParts(take, "Weapon rack")).toEqual({
    verb: "TAKE",
    object: "5.7 mm RIFLE",
  });
  expect(actionSpoken(take)).toBe("Take 5.7 mm rifle");

  // Bare verbs without an object are still shown in capitals.
  expect(actionLabel({ label: "Lock" }, "Gun locker")).toBe("LOCK");
  expect(actionSpoken({ label: "Lock" })).toBe("Lock");
});
