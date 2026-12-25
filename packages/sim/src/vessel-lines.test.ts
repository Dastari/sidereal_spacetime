/** Pipes and cables under the floor of a design (#876): laid by the rules of the player's own lines. */
import { expect, test } from "vitest";
import { SHIP_PLANS } from "@sidereal/content/prefabs";
import {
  parseShipPrefabJson,
  canonicalShipPrefabJson,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabShipSystems } from "./prefab-ship-systems";
import { roomsOfLine } from "./service-laying";
import {
  designLineNodes,
  designLines,
  editDesignLines,
  readLineCommand,
  type VesselLineCommand,
} from "./vessel-lines";

const catalog = defaultPrefabComponentCatalog(),
  { revision } = catalog,
  plain = SHIP_PLANS.find((p) => !p.authoredGameplay)!;
const step = (doc: ShipPrefabDocumentV1, command: VesselLineCommand) => {
  const done = editDesignLines(doc, readLineCommand([command])!, catalog);
  if ("refusal" in done) throw new Error(done.refusal);
  // As the draft store keeps it.
  return {
    ...done,
    document: parseShipPrefabJson(canonicalShipPrefabJson(done.document)),
  };
};
const power = (doc: ShipPrefabDocumentV1) =>
  designLines(doc, revision).routes.filter((r) => r.networkKind === "power");
/** Two machines that both hang on the root, and the line of the second one. */
const [first, second] = power(plain),
  root = second!.fromNodeId,
  chain = {
    ...({ do: "lay-line", kind: "power" } as const),
    ...{ from: first!.toNodeId, to: second!.toNodeId, corners: [] },
  };

test("a line is laid and the old one taken up, and undo gives the standard lines back", () => {
  expect(plain.serviceLines).toBeUndefined();
  const laid = step(plain, chain);
  expect(laid.words).toMatch(/^Laid a power cable from /);
  expect(() => step(laid.document, chain)).toThrow("joined already");
  const taken = step(laid.document, { do: "take-line", id: second!.routeId }),
    ends = power(taken.document).map((r) => [r.fromNodeId, r.toNodeId]);
  expect(ends).toContainEqual([chain.from, chain.to]);
  expect(ends).not.toContainEqual([root, chain.to]);
  // All others lie where they lay, to the centimetre.
  expect(
    power(taken.document).find((r) => r.routeId === first!.routeId),
  ).toEqual(first);
  const back = [...taken.undo, ...laid.undo].reduce(
    (doc, command) => step(doc, command).document,
    taken.document,
  );
  expect(back).toEqual(parseShipPrefabJson(canonicalShipPrefabJson(plain)));
});

test("no machine is left without a line, and a machine that goes takes only its own along", () => {
  expect(() => step(plain, { do: "take-line", id: second!.routeId })).toThrow(
    "Lay another line to it first",
  );
  const { document } = step(step(plain, chain).document, {
      ...{ do: "take-line", id: second!.routeId },
    } as const),
    without = {
      ...document,
      mounts: document.mounts.filter((m) => `mount:${m.id}` !== chain.from),
    };
  // What hung on it hangs on the root again.
  expect(
    power(without).some(
      (r) => r.fromNodeId === root && r.toNodeId === chain.to,
    ),
  ).toBe(true);
});

test("a line stays under the floor, and one that crosses a room runs under it", () => {
  expect(() => step(plain, { ...chain, corners: [[0, 60]] })).toThrow(
    "under the floor",
  );
  const rooms = [
    { rect: [2, 0, 4, 4] as const },
    { rect: [8, 0, 9, 4] as const },
  ];
  expect(
    roomsOfLine(
      [
        [0, 1],
        [6, 1],
      ],
      rooms,
    ),
  ).toEqual([rooms[0]]);
});

test("a ship runs on the lines of its design", () => {
  const { document } = step(plain, chain),
    before = compilePrefabShipSystems(plain, revision),
    after = compilePrefabShipSystems(document, revision);
  expect(after.report.connectionMode).toBe("explicit");
  expect(after.inputHash).not.toBe(before.inputHash);
  expect(after.report.power.modes.cruise).toEqual(
    before.report.power.modes.cruise,
  );
  expect(designLineNodes(document, revision).length).toBeGreaterThan(4);
});
