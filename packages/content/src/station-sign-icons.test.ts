import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "./station-plan";
import { roomIcon } from "./station-sign-icons";

it("gives rooms the picture people expect", () => {
  const icon = (id: string) => roomIcon(plan.rooms.find((r) => r.id === id)!);
  expect(
    Object.fromEntries(
      [
        "security",
        "food",
        "guns",
        "armour",
        "mounts",
        "eva",
        "hotel",
        "medical",
        "range",
        "h1",
        "zenith",
        "flift",
        "atrium",
        "library",
      ].map((id) => [id, icon(id)]),
    ),
  ).toEqual({
    security: "shield",
    food: "bowl",
    guns: "pistol",
    armour: "helmet",
    mounts: "turret",
    eva: "helmet",
    hotel: "bed",
    medical: "medical",
    range: "target",
    h1: "ship",
    zenith: "glass",
    flift: "lift",
    atrium: "tree",
    library: "book",
  });
  // Only the Arrivals hall is where you ask your way.
  expect(
    plan.rooms.filter((r) => roomIcon(r) === "info").map((r) => r.id),
  ).toEqual(["arrivals"]);
});
