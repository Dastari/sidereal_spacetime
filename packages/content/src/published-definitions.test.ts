import {
  validateDefinition,
  type DefinitionKind,
} from "@sidereal/sim/content-definitions";
import { expect, it } from "vitest";
import { INVENTORY_DEFINITIONS } from "./inventory";
import published from "./published-definitions.json";
import { publishedOver } from "./published-definitions";
import { LAB_WEAPONS } from "./weapons";

it("stands over the catalogue of the code, and adds what is new", () => {
  const all = publishedOver(
    [
      { id: "a", n: 1 },
      { id: "b", n: 1 },
    ],
    {
      b: { id: "b", n: 2 },
      c: { id: "c", n: 3 },
    },
  );
  expect(all.map(({ id, n }) => `${id}${n}`)).toEqual(["a1", "b2", "c3"]);
});
it("holds only values that the registry would take, and the game uses them", () => {
  for (const [kind, entries] of Object.entries(published))
    for (const [id, payload] of Object.entries(entries)) {
      expect(
        validateDefinition(kind as DefinitionKind, id, payload),
        `${kind}:${id}`,
      ).toMatchObject({ ok: true });
      expect(
        kind === "weapon"
          ? LAB_WEAPONS[id]
          : INVENTORY_DEFINITIONS.find((d) => d.id === id),
      ).toEqual(payload);
    }
});
