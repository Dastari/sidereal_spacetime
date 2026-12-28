import { STARTER_EQUIPMENT } from "@sidereal/content/definition-references";
import { describe, expect, it, vi } from "vitest";
import {
  activeAppearance,
  activeCharacter,
  createCharacterSelector,
  createRosterReader,
  plainError,
  stageCharacters,
} from "./character-roster";

const rows = <T>(...list: T[]) => ({ iter: () => list });
const character = (id: string, extra = {}) => ({
  id,
  name: "Name " + id,
  shipId: "ship-" + id,
  connected: false,
  ...extra,
});
const database = (over: Record<string, unknown> = {}) =>
  ({
    ownCharacters: rows(character("a", { connected: true }), character("b")),
    ownActiveCharacter: rows({ characterId: "a", revision: 3n }),
    ownAppearance: rows(
      { characterId: "b", appearanceJson: '{"hair":"#bbbbbb"}' },
      { characterId: "a", appearanceJson: '{"hair":"#aaaaaa"}' },
    ),
    ownShips: rows({ id: "ship-a", name: "Wren" }),
    ownInventoryState: rows({ carriedMassKg: 12, carryLimitKg: 60 }),
    ownInventoryItems: rows(
      { id: "1", definitionId: "missing", equipmentSlot: "chest" },
      { id: "2", definitionId: "missing", equipmentSlot: "" },
    ),
    ownInventoryHotbar: rows(
      { slot: 2, itemId: "2" },
      { slot: 0, itemId: "1" },
    ),
    ownCharacterVitals: rows({ characterId: "a", health: 80, maxHealth: 100 }),
    ownEvaSuit: rows({
      characterId: "a",
      oxygenLitres: 50,
      powerJ: 90_000,
      propellantKg: 5,
    }),
    ...over,
  }) as never;

describe("the active character", () => {
  it("is the server's choice, never the first row", () => {
    const db = database({
      ownActiveCharacter: rows({ characterId: "b", revision: 1n }),
    });
    expect(activeCharacter(db)).toMatchObject({ id: "b" });
    expect(activeAppearance(db)).toMatchObject({ characterId: "b" });
  });
  it("is nobody with several characters and no choice", () => {
    expect(
      activeCharacter(database({ ownActiveCharacter: rows() })),
    ).toBeUndefined();
  });
  it("is the only character of an account without a choice yet", () => {
    expect(
      activeCharacter(
        database({
          ownCharacters: rows(character("a")),
          ownActiveCharacter: undefined,
        }),
      ),
    ).toMatchObject({ id: "a" });
  });
});

describe("the roster", () => {
  it("adds equipment and vitals only to the active connected character", () => {
    const [a, b] = createRosterReader().read(database(), {
      location: "On board",
    });
    expect(a).toMatchObject({
      shipName: "Wren",
      location: "On board",
      look: { hair: "#aaaaaa" },
      health: { value: 80, max: 100 },
      carried: { massKg: 12, limitKg: 60 },
      suit: undefined,
    });
    expect(a.equipment?.map((e) => e.slot)).toEqual(["chest"]);
    expect(a.quickSlots?.map((e) => [e.index, e.id])).toEqual([
      [1, "1"],
      [3, "2"],
    ]);
    expect(b.look).toEqual({ hair: "#bbbbbb" });
    for (const key of ["health", "suit", "carried", "equipment", "location"])
      expect(b).not.toHaveProperty(key);
  });
  it("only shows suit reserves while the active character wears the full kit", () => {
    const reader = createRosterReader();
    const kit = [
      { id: "1", definitionId: "wardrobe-suit-body", equipmentSlot: "uniform" },
      {
        id: "2",
        definitionId: "wardrobe-suit-helmet",
        equipmentSlot: "helmet",
      },
      { id: "3", definitionId: "wardrobe-suit-pack", equipmentSlot: "back" },
      { id: "4", definitionId: "wardrobe-suit-boots", equipmentSlot: "boots" },
    ];
    const reserves = () =>
      reader.read(database({ ownInventoryItems: rows(...kit) }))[0]?.suit;
    expect(reserves()).toEqual({
      oxygen: { value: 50, max: 100 },
      power: { value: 90, max: 180 },
      propellant: { value: 5, max: 10 },
    });
    kit[1]!.equipmentSlot = "";
    expect(reserves()).toBeUndefined();
  });
  it("names the station for a character who is aboard one", () => {
    const [, b] = createRosterReader().read(
      database({
        visibleStations: rows({ stationId: "ship-b", name: "Keystone" }),
      }),
    );
    expect(b).toMatchObject({ shipName: "Keystone", onStation: true });
    // In another system the server does not tell of the station.
    const [far] = createRosterReader().read(
      database({ ownCharacters: rows({ ...character("b"), shipId: "tumbe" }) }),
    );
    expect(far).toMatchObject({ shipName: "Tumbe", onStation: true });
  });
  it("keeps every character in its slot whatever order the rows arrive in", () => {
    const read = (...ids: string[]) =>
      createRosterReader()
        .read(
          database({ ownCharacters: rows(...ids.map((i) => character(i))) }),
        )
        .map((entry) => entry.id);
    expect(read("c", "a", "b")).toEqual(read("b", "c", "a"));
  });
  it("does not lend one character's inventory to another during a switch", () => {
    const [a] = createRosterReader().read(
      database({ ownCharacters: rows(character("a"), character("b")) }),
    );
    expect(a.equipment).toBeUndefined();
  });
  it("dresses every character from the server's roster equipment", () => {
    const [, b] = createRosterReader().read(
      database({
        ownRosterEquipment: rows(
          { characterId: "a", equipmentJson: "{}" },
          {
            characterId: "b",
            level: 7,
            equipmentJson:
              '{"chest":"crew-marine-chest","hand":"compact-pistol"}',
          },
        ),
      }),
    );
    expect(b.level).toBe(7);
    expect(b.appearance).toMatchObject({
      equippedComponents: { chest: "marine-chest" },
      weapon: "pistol",
    });
    expect(b.appearance.equipmentItem).toBeTruthy();
    // Names and tiles stay with the active character.
    expect(b).not.toHaveProperty("equipment");
  });
  it("keeps the last seen outfit when the server has no roster equipment", () => {
    const reader = createRosterReader();
    const worn = rows({
      id: "1",
      definitionId: "crew-marine-chest",
      equipmentSlot: "chest",
    });
    reader.read(database({ ownInventoryItems: worn }));
    const switched = {
      ownCharacters: rows(character("a"), character("b", { connected: true })),
      ownActiveCharacter: rows({ characterId: "b", revision: 4n }),
      ownInventoryItems: rows(),
    };
    for (const missing of [
      undefined,
      rows(),
      rows({ characterId: "a", equipmentJson: "{" }),
    ]) {
      const [a] = reader.read(
        database({ ...switched, ownRosterEquipment: missing }),
      );
      expect(a.appearance.equippedComponents).toEqual({
        chest: "marine-chest",
      });
    }
  });
  it("survives a damaged saved look", () => {
    const [a] = createRosterReader().read(
      database({
        ownAppearance: rows({ characterId: "a", appearanceJson: "{" }),
      }),
    );
    expect(a.look).toEqual({});
  });
  it("shows nobody until the look of a new character is here", () => {
    for (const ownAppearance of [rows(), undefined]) {
      const [made] = createRosterReader().read(
        database(ownAppearance ? { ownAppearance } : {}),
      );
      expect(
        stageCharacters([{ id: "a", look: made.look, character: made }]).length,
      ).toBe(ownAppearance ? 0 : 1);
    }
  });
  it("shows unsaved edits on the stage", () => {
    const look = { hair: "#aaaaaa" };
    const [saved] = createRosterReader().read(database());
    const list = stageCharacters([
      { id: "a", look: saved.look, character: saved },
      { id: "new", look },
    ]);
    expect(list[0].appearance).toBe(saved.appearance);
    expect(list[1]).toMatchObject({
      id: "new",
      preset: "engineer",
      // The starter kit: a pack and basic clothes in the default role's colours.
      appearance: {
        hair: "#aaaaaa",
        backpack: true,
        equippedComponents: {
          back: "field-pack",
          uniform: "wardrobe-basic-jumpsuit",
          boots: "wardrobe-basic-deck-boots",
        },
        suit: "#C96D22",
      },
    });
  });
  it("previews a new character exactly as the roster shows it once created", () => {
    for (const look of [
      {},
      { outfit: "medic" as const },
      { suit: "#345678" },
    ]) {
      const [preview] = stageCharacters([{ id: "new", look }]);
      const [created] = createRosterReader().read(
        database({
          ownCharacters: rows(character("new")),
          ownActiveCharacter: rows(),
          ownAppearance: rows({
            characterId: "new",
            appearanceJson: JSON.stringify(look),
          }),
          ownRosterEquipment: rows({
            characterId: "new",
            // The world test compares this list with the issued kit.
            equipmentJson: JSON.stringify(
              Object.fromEntries(
                STARTER_EQUIPMENT.map((i) => [i.equipmentSlot, i.definitionId]),
              ),
            ),
          }),
        }),
      );
      expect(preview.appearance).toEqual(created.appearance);
    }
  });
});

describe("switching", () => {
  function selector() {
    const pending: {
      id: string;
      resolve: () => void;
      reject: (e: unknown) => void;
    }[] = [];
    let active = { characterId: "a", revision: 1n };
    const onBusy = vi.fn(),
      onError = vi.fn();
    const selectCharacter = vi.fn(
      ({ characterId }: { characterId: string }) =>
        new Promise<void>((resolve, reject) =>
          pending.push({
            id: characterId,
            resolve: () => {
              active = { characterId, revision: active.revision + 1n };
              resolve();
            },
            reject,
          }),
        ),
    );
    const select = createCharacterSelector({
      connection: () => ({
        isActive: true,
        db: { ownActiveCharacter: { iter: () => [active] } } as never,
        reducers: { selectCharacter },
      }),
      onBusy,
      onError,
    });
    return { select, pending, onBusy, onError, selectCharacter };
  }
  it("keeps only the newest choice while one is on its way", async () => {
    const f = selector();
    const first = f.select("b"),
      skipped = f.select("c"),
      last = f.select("d");
    expect(await skipped).toBe(false);
    expect(f.pending.map((p) => p.id)).toEqual(["b"]);
    f.pending[0].resolve();
    expect(await first).toBe(true);
    await vi.waitFor(() => expect(f.pending).toHaveLength(2));
    f.pending[1].resolve();
    expect(await last).toBe(true);
    expect(f.selectCharacter.mock.calls.map(([a]) => a)).toMatchObject([
      { characterId: "b", expectedRevision: 1n },
      { characterId: "d", expectedRevision: 2n },
    ]);
    await vi.waitFor(() =>
      expect(f.onBusy.mock.calls).toEqual([[true], [false]]),
    );
  });
  it("reports a refusal in plain words", async () => {
    const f = selector();
    const choice = f.select("b");
    f.pending[0].reject(new Error("SenderError: Leave seat first"));
    expect(await choice).toBe(false);
    expect(f.onError).toHaveBeenLastCalledWith("Leave seat first");
  });
  it("does not ask for the character that is already active", async () => {
    const f = selector();
    expect(await f.select("a")).toBe(true);
    expect(f.selectCharacter).not.toHaveBeenCalled();
  });
  it("explains a missing connection", async () => {
    const onError = vi.fn();
    const select = createCharacterSelector({
      connection: () => null,
      onBusy: vi.fn(),
      onError,
    });
    expect(await select("b")).toBe(false);
    expect(onError).toHaveBeenLastCalledWith(
      "Reconnect before choosing a character.",
    );
  });
});

it("strips error class names", () => {
  expect(plainError(new TypeError("no"))).toBe("no");
  expect(plainError("Error: SenderError: Name taken")).toBe("Name taken");
});

it("shows location and earned level before inventory arrives, including EVA", () => {
  const reader = createRosterReader();
  const db = database({
    ownInventoryState: rows(),
    ownProgress: rows({ characterId: "a", experience: 0n }),
  });
  const [a, b] = reader.read(db, { location: "Bosona" });
  expect(a).toMatchObject({ location: "Bosona", level: 1 });
  expect(b.level).toBeUndefined();
  expect(reader.read(db)[0].location).toEqual("Wren");
});
