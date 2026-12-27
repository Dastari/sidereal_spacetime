import { WREN_PLAN } from "@sidereal/content/prefabs";
import {
  placeMount,
  type ShipPrefabDocumentV1,
  validateShipPrefab,
} from "@sidereal/content/ship-prefab";
import { expect, test } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  buttonDoors,
  buttonPlaceAt,
  editFittings,
  readFittingCommand,
  shutIn,
  type VesselFittingCommand,
  wallButtons,
} from "./vessel-fittings";

const catalog = defaultPrefabComponentCatalog();
/** The step as the server gets it, over the wire. */
const step = (doc: ShipPrefabDocumentV1, command: VesselFittingCommand) =>
  editFittings(
    doc,
    readFittingCommand(JSON.parse(JSON.stringify([command])))!,
    catalog,
  );
const does = (doc: ShipPrefabDocumentV1, command: VesselFittingCommand) => {
  const done = step(doc, command);
  if ("refusal" in done) throw new Error(done.refusal);
  return done;
};
const inner = () => buttonDoors(WREN_PLAN, catalog).find((d) => !d.refusal)!;
/** A free wall place in a room, tried from its middle outwards. */
const placeIn = (doc: ShipPrefabDocumentV1, room: string) => {
  const [x0, y0, x1, y1] = doc.rooms.find((r) => r.id === room)!.rect;
  for (let x = x0 + 0.25; x < x1; x += 0.25)
    for (let y = y0 + 0.25; y < y1; y += 0.25) {
      const place = buttonPlaceAt(doc, [x, y], catalog);
      if (
        place &&
        !(
          "refusal" in
          step(doc, { do: "add-button", ...place, doors: [inner().id] })
        )
      )
        return place;
    }
  throw new Error("No wall for a button in " + room);
};

test("a button on each side opens a door, and the door is free again without them", () => {
  const door = inner(),
    [here, there] = door.rooms as [string, string],
    one = does(WREN_PLAN, {
      do: "add-button",
      ...placeIn(WREN_PLAN, here),
      doors: [door.id],
    });
  expect(shutIn(one.document, catalog)?.room).toBe(
    WREN_PLAN.rooms.find((r) => r.id === there)!.label,
  );
  const both = does(one.document, {
    do: "add-button",
    ...placeIn(one.document, there),
    doors: [door.id],
  });
  expect(shutIn(both.document, catalog)).toBeUndefined();
  expect(
    validateShipPrefab(both.document, catalog).filter(
      (i) => i.severity === "error",
    ),
  ).toEqual(
    validateShipPrefab(WREN_PLAN, catalog).filter(
      (i) => i.severity === "error",
    ),
  );
  const mine = wallButtons(both.document, catalog).filter((b) =>
    b.doors.includes(door.id),
  );
  expect(mine.map((b) => b.room).sort()).toEqual([here, there].sort());
  let doc = both.document;
  for (const { id } of mine)
    doc = does(doc, { do: "take-button", id }).document;
  expect(doc.logic).toEqual(WREN_PLAN.logic);
  expect(does(both.document, both.undo[0]!).document).toEqual(one.document);
});

test("no button goes behind equipment, where nobody can press it", () => {
  const door = inner(),
    seen = new Set<string>();
  for (const m of WREN_PLAN.mounts.filter((m) => m.attach === "interior")) {
    const { rect } = placeMount(m, catalog.get(m.component), [], WREN_PLAN),
      middle: [number, number] = [
        (rect[0] + rect[2]) / 2,
        (rect[1] + rect[3]) / 2,
      ],
      place = buttonPlaceAt(WREN_PLAN, middle, catalog);
    if (!place) continue;
    const tried = step(WREN_PLAN, {
      ...{ do: "add-button", ...place, doors: [door.id] },
    });
    if ("refusal" in tried) seen.add(tried.refusal);
  }
  expect([...seen]).toContainEqual(
    expect.stringMatching(
      /^Nobody can reach a button there: .+ is in the way$/,
    ),
  );
});

test("the airlock keeps its buttons and its doors", () => {
  const fixed = wallButtons(WREN_PLAN, catalog).filter((b) => b.airlock);
  expect(fixed.length).toBeGreaterThan(0);
  expect(step(WREN_PLAN, { do: "take-button", id: fixed[0]!.id })).toEqual({
    refusal: "This button belongs to the airlock and stays",
  });
  const lock = buttonDoors(WREN_PLAN, catalog).find((d) =>
    d.refusal?.startsWith("The airlock"),
  )!;
  expect(
    step(WREN_PLAN, {
      do: "add-button",
      ...placeIn(WREN_PLAN, inner().rooms[0]!),
      doors: [lock.id],
    }),
  ).toEqual({ refusal: "The airlock works this door" });
});

test("skylights come, move and go, but not over each other or off the roof", () => {
  const bare = { ...WREN_PLAN, skylights: [] };
  let made: ReturnType<typeof does> | undefined;
  for (let x = -20; x < 20 && !made; x++)
    for (let y = -10; y < 10 && !made; y++) {
      const tried = step(bare, {
        ...{ do: "add-skylight", at: [x, y], size: [2, 3] },
      });
      if (!("refusal" in tried)) made = tried;
    }
  const { document } = made!,
    { id, at } = document.skylights[0]!;
  expect(
    step(document, {
      ...{ do: "add-skylight", at: [at[0] + 1, at[1]], size: [2, 3] },
    }),
  ).toEqual({ refusal: "Another skylight is there" });
  expect(
    step(document, {
      ...{ do: "move-skylight", id, at: [90, 90], size: [2, 3] },
    }),
  ).toEqual({ refusal: "Skylights sit fully on a hull roof" });
  expect(does(document, { do: "take-skylight", id }).document).toEqual(bare);
});

test("a step that cannot be read is refused, others are left to their own reader", () => {
  expect(readFittingCommand([{ do: "remove", id: "x" }])).toBeUndefined();
  expect(() =>
    readFittingCommand([{ do: "add-button", at: [1], normal: "up" }]),
  ).toThrow("cannot be read");
});
