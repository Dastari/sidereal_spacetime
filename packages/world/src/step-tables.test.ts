import { expect, test } from "vitest";
import world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { REMEMBERED, rememberingTables } from "./step-tables";

type Any = any;
const { tables } = world.schemaType as Any;

test("remembers by the primary key, and only rows that come back as they were written", () => {
  for (const [name, [key, list]] of Object.entries<Any>(REMEMBERED)) {
    const { columns, resolvedIndexes } = tables[name];
    expect(columns[key]?.columnMetadata.isPrimaryKey, name).toBe(true);
    // The database rounds an F32 and memory would not; a copy of a row shares its lists and objects.
    for (const [column, { typeBuilder }] of Object.entries<Any>(columns)) {
      const { tag, value } = typeBuilder.algebraicType;
      expect(["F32", "Array"], name + "." + column).not.toContain(tag);
      if (tag === "Product")
        expect(value.elements, name + "." + column).toHaveLength(1);
    }
    if (list) {
      const [column] = resolvedIndexes.find(
        (i: Any) => i.name === list,
      ).columns;
      expect(["String", "Product"]).toContain(
        columns[column].typeBuilder.algebraicType.tag,
      );
    }
  }
});

test("a step reads a row once and always sees its own writes, whichever way they are made", () => {
  const { harness, operatorAuth } = createWorldTestContext();
  harness.withReducerTx(operatorAuth, (c) => written(c as Any));
});

function written(ctx: Any) {
  const plain = ctx.db;
  const visit = (characterId: string, stationId = "a", deck = 1) => ({
    ...{ characterId, stationId, deck, visitId: "v-" + characterId },
    ...{ owner: ctx.sender, z: 0, linkId: "", hangarId: "" },
    ...{ returnShipId: "", returnX: 0, returnY: 0, revision: 1n },
  });
  for (const id of ["one", "two", "three"])
    plain.stationVisit.insert(visit(id));
  const same = () => {
    const { stationVisit } = ctx.db;
    expect([...stationVisit.iter()]).toEqual([...plain.stationVisit.iter()]);
    for (const id of ["one", "two", "three", "four"])
      expect(stationVisit.characterId.find(id) ?? null).toEqual(
        plain.stationVisit.characterId.find(id) ?? null,
      );
    for (const id of ["a", "b"])
      expect([...stationVisit.by_station.filter(id)]).toEqual([
        ...plain.stationVisit.by_station.filter(id),
      ]);
  };
  rememberingTables(ctx, () => {
    const { stationVisit } = ctx.db;
    same();
    stationVisit.characterId.update(visit("one", "b", 2));
    same();
    stationVisit.insert(visit("four"));
    same();
    stationVisit.characterId.delete("two");
    same();
    stationVisit.delete(stationVisit.characterId.find("three"));
    same();
    // What somebody does to their copy is theirs.
    stationVisit.characterId.find("one").deck = 9;
    for (const row of stationVisit.by_station.filter("a")) row.deck = 9;
    for (const row of stationVisit.iter()) row.deck = 9;
    same();
    stationVisit.insert(visit("two", "b"));
    stationVisit.by_station.delete("b");
    same();
    // Not a word from the memory once the step is over.
    stationVisit.characterId.find("four");
  });
  expect(ctx.db).toBe(plain);
  plain.stationVisit.characterId.update(visit("four", "b", 3));
  expect(() =>
    rememberingTables(ctx, () => {
      same();
      throw Error("stop");
    }),
  ).toThrow("stop");
  expect(ctx.db).toBe(plain);
}

test("visits and Watch rows are read once until a write or the end of the transaction", () => {
  let scans = 0,
    patrols = 0;
  const row = { characterId: "one", stationId: "port", deck: 1 };
  const table = () => ({
    characterId: {
      find: (_id: string) => {
        throw Error("already read with the group");
      },
      update: (next: typeof row) => Object.assign(row, next),
    },
    by_station: {
      filter: (_stationId: string) => {
        patrols++;
        return [{ ...row }];
      },
    },
    iter: () => {
      scans++;
      return [{ ...row }].values();
    },
  });
  const ctx = { db: { stationVisit: table(), watchPerson: table() } };
  const read = () => {
    const { stationVisit, watchPerson } = ctx.db;
    expect([...stationVisit.iter()]).toEqual([row]);
    expect(stationVisit.characterId.find("one")).toEqual(row);
    expect([...watchPerson.by_station.filter("port")]).toEqual([row]);
    expect(watchPerson.characterId.find("one")).toEqual(row);
  };
  rememberingTables(ctx, () => {
    read();
    read();
    expect([scans, patrols]).toEqual([1, 1]);
    ctx.db.stationVisit.characterId.update({ ...row, deck: 2 });
    ctx.db.watchPerson.characterId.update({ ...row, deck: 2 });
    read();
    read();
    expect([scans, patrols]).toEqual([2, 2]);
  });
  row.deck = 3;
  rememberingTables(ctx, read);
  expect([scans, patrols]).toEqual([3, 3]);
});

test("a known row is not asked of the database again", () => {
  let asked = 0;
  const row = { id: "one", localX: 1 },
    character = {
      insert: (r: object) => r,
      id: {
        find: () => (asked++, row),
        update: (r: object) => r,
      },
    },
    ctx = { db: { character } } as Any;
  rememberingTables(ctx, () => {
    ctx.db.character.id.find("one");
    expect(ctx.db.character.id.find("one")).toEqual(row);
    ctx.db.character.id.update({ ...row, localX: 2 });
    expect(ctx.db.character.id.find("one").localX).toBe(2);
  });
  expect(asked).toBe(1);
});
