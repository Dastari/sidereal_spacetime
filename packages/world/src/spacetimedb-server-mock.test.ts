import { expect, test } from "vitest";
import { createSpacetimeServerMock } from "./spacetimedb-server-mock";

test("shared spacetimedb/server stand-in supports chained column modifiers, row shapes, Range and SenderError", () => {
  const mod = createSpacetimeServerMock();
  expect(() => mod.t.string().primaryKey().default("")).not.toThrow();
  expect((mod.t.string().primaryKey().default("") as any).primaryKey).toBe(
    true,
  );
  expect(() => mod.t.u64().index("btree").default(0n)).not.toThrow();
  expect(() => mod.t.bool().unique().default(false)).not.toThrow();
  expect(mod.t.row("SampleRow", { id: mod.t.string() })).toEqual({
    name: "SampleRow",
    fields: { id: expect.anything() },
  });
  const r = new mod.Range({ tag: "inclusive", value: 1 }, null);
  expect(r.from).toEqual({ tag: "inclusive", value: 1 });
  expect(r.to).toEqual({ tag: "unbounded" });
  const err = new mod.SenderError("denied");
  expect(err).toBeInstanceOf(Error);
  expect(err.message).toBe("denied");
});
