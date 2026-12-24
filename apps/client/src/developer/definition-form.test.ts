import { CONTENT_DEFINITION_SEED } from "@sidereal/content/content-definition-seed";
import {
  DEFINITION_KIND_SPECS,
  validateDefinition,
  type DefinitionKind,
} from "@sidereal/sim/content-definitions";
import { describe, expect, it, vi } from "vitest";
import { definitionGroups, withValue, type Payload } from "./definition-form";

function form(kind: DefinitionKind, value: Payload, base = value) {
  const change = vi.fn<(next: Payload, label: string) => void>();
  const groups = definitionGroups({
    ...{ fields: DEFINITION_KIND_SPECS[kind].fields, title: "Values" },
    ...{ value, base, change, issues: [] },
  });
  const field = (id: string) => {
    const f = groups.flatMap((g) => g.fields).find((x) => x.id === id);
    if (!f) throw Error(`No field ${id}`);
    return f;
  };
  const type = (id: string, next: unknown) => {
    (field(id) as unknown as { onChange(v: unknown): void }).onChange(next);
    return change.mock.lastCall![0];
  };
  return { groups, field, type, change };
}

describe("the form of a definition", () => {
  it("shows everything the game ships with, and changing nothing is no change", () => {
    for (const { kind, definitionId, payload } of CONTENT_DEFINITION_SEED) {
      const { groups } = form(kind, payload),
        ids = groups.flatMap((g) => g.fields.map((f) => f.id));
      expect(new Set(ids).size, definitionId).toBe(ids.length);
      expect(new Set(groups.map((g) => g.id)).size).toBe(groups.length);
      expect(groups.some((g) => g.fields.some((f) => f.onReset))).toBe(false);
    }
  });
  it("keeps a definition valid when each value is written back as it was", () => {
    const seen = new Set<string>();
    for (const { kind, definitionId, payload } of CONTENT_DEFINITION_SEED) {
      if (seen.has(kind)) continue;
      seen.add(kind);
      const { groups, change } = form(kind, payload);
      for (const f of groups.flatMap((g) => g.fields)) {
        if (f.kind === "fact" || f.kind === "level") continue;
        if (f.label === "Has one") continue;
        (f.onChange as (v: unknown) => void)(f.value);
        const checked = validateDefinition(
          kind,
          definitionId,
          change.mock.lastCall![0],
        );
        expect(checked.ok, `${kind} ${f.id}`).toBe(true);
      }
    }
  });
  it("takes an optional value away when it is emptied", () => {
    const { type } = form("weapon", { damage: 5, reloadMs: 900 });
    expect(type("reloadMs", "")).toEqual({ damage: 5 });
    expect(type("reloadMs", "1200")).toEqual({ damage: 5, reloadMs: 1200 });
    expect(type("mode", "melee")).toMatchObject({ mode: "melee" });
    expect(type("mode", "")).not.toHaveProperty("mode");
  });
  it("switches a part on with values that can be edited, and off again", () => {
    const { type, groups } = form("item", { id: "bag" });
    expect(groups.find((g) => g.id === "storage")!.fields).toHaveLength(1);
    const on = type("storage", true);
    expect(on.storage).toMatchObject({ width: 1, height: 1 });
    expect(
      form("item", on).groups.find((g) => g.id === "storage")!.fields.length,
    ).toBeGreaterThan(3);
    expect(form("item", on).type("storage", false)).toEqual({ id: "bag" });
  });
  it("marks what differs from the published one and puts it back", () => {
    const { field, change } = form("weapon", { damage: 8 }, { damage: 5 });
    field("damage").onReset!();
    expect(change).toHaveBeenLastCalledWith({ damage: 5 }, "Damage");
  });
  it("makes lists longer and shorter", () => {
    const loot = { rolls: 1, entries: [] as unknown[] };
    const more = form("loot_table", loot).type("entries", 2);
    expect(more.entries).toHaveLength(2);
    expect(form("loot_table", more).type("entries", 1).entries).toHaveLength(1);
  });
  it("only reads without a right to change", () => {
    const groups = definitionGroups({
      ...{ fields: DEFINITION_KIND_SPECS.weapon.fields, title: "Values" },
      ...{ value: { damage: 5 }, base: { damage: 4 }, issues: [] },
    });
    for (const f of groups.flatMap((g) => g.fields)) {
      expect(f.disabled).toBe(true);
      expect(f.onReset).toBeUndefined();
    }
  });
});
it("changes one value deep inside and leaves the rest", () => {
  const was = { a: [{ b: 1 }, { b: 2 }], c: 3 };
  expect(withValue(was, ["a", 1, "b"], 5)).toEqual({
    a: [{ b: 1 }, { b: 5 }],
    c: 3,
  });
  expect(was.a[1]).toEqual({ b: 2 });
});
