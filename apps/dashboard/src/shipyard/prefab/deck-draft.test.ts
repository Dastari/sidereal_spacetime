import { expect, it } from "vitest";
import { EDITABLE_PREFAB_SHIPS } from "@sidereal/content/prefabs";
import {
  blankShipPrefab,
  deriveInterior,
  placeMount,
  placeMountTile,
  readShipPrefab,
  validateShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { addRoom, addVolume, placeEdge, removeSelection } from "./commands";
import {
  addDraftDeck,
  copyDraftDeck,
  DECK_PITCH,
  deckOffset,
  deckToolAllowed,
  mergeDeck,
  projectDeck,
  removeTopDeck,
  topDeck,
} from "./deck-draft";
import { applyCommand, createHistory, redo, undo } from "./history";
import { planHit } from "./spatial-edit";

const base = blankShipPrefab("test.s.draft", "Draft");
const catalog = defaultPrefabComponentCatalog();

it("adds a glazed, chamfered bridge on clear roof cells of every editable preset", () => {
  for (const draft of EDITABLE_PREFAB_SHIPS) {
    const stacked = addDraftDeck(draft, catalog);
    const upper = projectDeck(stacked, 1);
    expect(upper.volumes, draft.id).toHaveLength(1);
    expect(upper.volumes[0].faceStyle).toBe("windows");
    expect(
      upper.volumes[0].tiles.filter((t) => t.shape === "slope1"),
    ).toHaveLength(4);
    expect(upper.edges[0].type).toBe("canopy.upright");
    expect(deriveInterior(upper).station, draft.id).toBeTruthy();
    expect(upper.mounts).toHaveLength(0);
    expect(upper.mountTiles).toBeUndefined();
    const roof = new Set(
      draft.volumes
        .filter((v) => v.kind === "hull" && v.height === "deck")
        .flatMap((v) =>
          v.tiles
            .filter((t) => t.shape === "square" && !t.bow)
            .map((t) => `${t.x},${t.y}`),
        ),
    );
    const blocked = [
      ...(draft.mountTiles ?? []).map((t) => placeMountTile(t, []).rect),
      ...draft.mounts
        .filter((m) => m.attach === "top")
        .map((m) => placeMount(m, catalog.get(m.component), [], draft).rect),
      ...draft.skylights.map(({ at: [x, y], size: [w, h] }) => [
        x,
        y,
        x + w,
        y + h,
      ]),
    ];
    for (const { x, y, bow } of upper.volumes[0].tiles) {
      expect(bow).toBeUndefined();
      expect(roof.has(`${x},${y}`), draft.id).toBe(true);
      expect(
        blocked.some(
          ([a, b, c, d]) => x < c && x + 1 > a && y < d && y + 1 > b,
        ),
        draft.id,
      ).toBe(false);
    }
    expect(removeTopDeck(stacked)).toEqual(draft);
    expect(readShipPrefab(stacked).decks).toHaveLength(2);
  }
});

it("uses a one-cell shoulder, never bridges a void and only builds on the top deck", () => {
  const stacked = addDraftDeck(base, catalog);
  expect(projectDeck(stacked, 1).rooms[0].rect).toEqual([1, 1, 7, 3]);
  expect(addDraftDeck(stacked, catalog)).toBe(stacked);
  const blocked: ShipPrefabDocumentV1 = {
    ...base,
    skylights: [{ id: "sky", at: [0, 0], size: [8, 4] }],
  };
  expect(addDraftDeck(blocked, catalog)).toBe(blocked);
  const holed = {
    ...base,
    volumes: base.volumes.map((v) => ({
      ...v,
      tiles: v.tiles.filter((t) => t.x !== 3),
    })),
  };
  expect(projectDeck(addDraftDeck(holed, catalog), 1).rooms[0].rect).toEqual([
    4, 0, 8, 4,
  ]);
  const pitched = {
    ...base,
    volumes: base.volumes.map((v) => ({
      ...v,
      tiles: v.tiles.map((t) => ({
        ...t,
        bow: { step: 1 as const, axis: 0 as const },
      })),
    })),
  };
  expect(addDraftDeck(pitched, catalog)).toBe(pitched);
});

it("keeps a single deck intact, copies rooms for cutaways, and prevents launch with multiple decks", () => {
  const draft = placeEdge(base, {
    a: [4, 1],
    b: [4, 3],
    type: "door.standard",
  }).doc;
  expect(projectDeck(draft, 0)).toBe(draft);
  const stacked = copyDraftDeck(draft, 0);
  expect(projectDeck(stacked, 0)).toEqual(draft);
  expect(stacked.decks).toHaveLength(2);
  const upper = projectDeck(stacked, 1);
  expect(deriveInterior(upper).floors).toHaveLength(
    deriveInterior(base).floors.length,
  );
  expect(upper.edges).toHaveLength(1);
  for (const key of ["edges", "volumes", "rooms"] as const) {
    expect(stacked[key].map((row) => row.deck)).toEqual([0, 1]);
    expect(stacked[key][0].id).not.toBe(stacked[key][1].id);
  }
  expect(readShipPrefab(JSON.parse(JSON.stringify(stacked)))).toEqual(stacked);
  expect(validateShipPrefab(stacked, catalog).map((i) => i.code)).toContain(
    "decks.launch",
  );
  expect(removeTopDeck(stacked)).toEqual(draft);
  const history = applyCommand(createHistory(draft), "Add deck", stacked);
  expect(undo(history).present).toBe(draft);
  expect(redo(undo(history)).present).toBe(stacked);
});

it("isolates overlapping coordinates and remaps generated IDs and selections across decks", () => {
  const stacked = copyDraftDeck(base, 0),
    upper = projectDeck(stacked, 1);
  const cleared = removeSelection(upper, {
    kind: "room",
    id: upper.rooms[0].id,
  });
  const result = mergeDeck(
    stacked,
    1,
    addRoom(cleared, { type: "quarters", label: "Bridge", rect: [4, 0, 8, 4] }),
  );
  expect(result.select).toEqual({ kind: "room", id: "bridge-d2" });
  expect(result.doc.rooms[1].type).toBe("quarters");
  expect(result.doc.rooms[0]).toBe(base.rooms[0]);
  const extra = mergeDeck(result.doc, 1, addVolume(projectDeck(result.doc, 1)));
  expect(extra.doc.volumes[2].deck).toBe(1);
  expect(extra.doc.volumes[2].id).not.toBe("hull");
  const main = projectDeck(extra.doc, 0);
  const edited = mergeDeck(extra.doc, 0, {
    doc: removeSelection(main, { kind: "room", id: "bridge" }),
  }).doc;
  expect(edited.rooms).toEqual([result.doc.rooms[1]]);
  expect(edited.decks).toBe(stacked.decks);
});

it("preserves equipment and logic on deck zero, including absent legacy mount rules", () => {
  const draft: ShipPrefabDocumentV1 = {
    ...base,
    fixtures: [],
    logic: { devices: [], links: [] },
  };
  delete draft.mountTiles;
  const stacked = copyDraftDeck(draft, 0),
    upper = projectDeck(stacked, 1);
  expect(upper.logic).toBeUndefined();
  expect(upper.fixtures).toBeUndefined();
  expect(upper.mountTiles).toBeUndefined();
  expect(mergeDeck(stacked, 1, { doc: upper }).doc).toEqual(stacked);
  for (const tool of [
    "storage",
    "mount",
    "skylight",
    "button",
    "tile",
  ] as const) {
    expect(deckToolAllowed(0, tool)).toBe(true);
    expect(deckToolAllowed(1, tool)).toBe(false);
  }
});

it("keeps shifted hulls registered on one lattice and raycasts at the elevated work plane", () => {
  const shifted = {
    ...base,
    volumes: base.volumes.map((v) => ({
      ...v,
      tiles: v.tiles.map((t) => ({ ...t, x: t.x + 3, y: t.y - 2 })),
    })),
  };
  expect(DECK_PITCH).toBe(2.75);
  expect(deckOffset(base, shifted, 2, false)).toEqual([2, 5.5, -3]);
  expect(deckOffset(base, shifted, 2, true)).toEqual([2, 19.25, -3]);
  expect(
    planHit([4, 2], DECK_PITCH, {
      origin: { x: 0, y: 3.75, z: 0 },
      direction: { x: -1, y: -1, z: 1 },
    }),
  ).toEqual([3, 3]);
});

it("keeps the main deck, respects the reader's eight-deck limit and guards shared geometry budgets", () => {
  expect(removeTopDeck(base)).toBe(base);
  let stacked = base;
  for (let i = 0; i < 7; i++) stacked = copyDraftDeck(stacked, i);
  expect(topDeck(stacked)).toBe(7);
  expect(copyDraftDeck(stacked, 0)).toBe(stacked);
  expect(readShipPrefab(stacked).decks).toHaveLength(8);
  const full = {
    ...base,
    volumes: Array.from({ length: 32 }, (_, i) => ({
      ...base.volumes[0],
      id: `hull-${i}`,
    })),
  };
  expect(copyDraftDeck(full, 0)).toBe(full);
});
