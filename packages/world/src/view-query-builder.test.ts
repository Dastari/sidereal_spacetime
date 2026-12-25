import { expect, test } from "vitest";
import {
  leaveOutQueryBuilder,
  tablesWithoutQueryBuilder,
} from "./view-query-builder";

test("the SDK finds no tables to build queries for once a view has run on the host, and ours stay", () => {
  const tables = { ship: {}, character: {} },
    schema = { tables };
  const ours = tablesWithoutQueryBuilder(schema);
  leaveOutQueryBuilder();
  expect(schema.tables).toBe(tables);
  leaveOutQueryBuilder(true);
  expect(Object.values(schema.tables)).toEqual([]);
  expect(Object.keys(ours)).toEqual(["ship", "character"]);
});
