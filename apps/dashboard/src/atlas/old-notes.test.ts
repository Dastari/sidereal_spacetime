import { expect, test } from "vitest";
import { oldNotes } from "./old-notes";
import { readStudio } from "./atlas-routes";

test("old notes preserves raw draft strings and never reads unrelated storage", () => {
  const drafts: Record<string, string> = {
    "sidereal.atlas.drafts.v1.q":
      '{"mode":"quests","summary":"First line\\nSecond"}',
    "sidereal.atlas.drafts.v1.n": '{"mode":"npcs"',
    "sidereal.atlas.drafts.v1.c": '{"mode":"crew"}',
    "sidereal.definitions.edits.v1": "{}",
    "sidereal.prefab.draft.v1:design": "",
  };
  const keys = [
    ...Object.keys(drafts),
    "oidc.user:provider",
    "sidereal.definitions.edits.v1.extra",
    "sidereal.atlas.drafts.v10.secret",
  ];
  const notes = oldNotes({
    length: keys.length,
    key: (i) => keys[i],
    getItem: (key) => {
      expect(Object.hasOwn(drafts, key)).toBe(true);
      return drafts[key];
    },
  });
  expect(JSON.parse(JSON.stringify(notes))).toEqual(drafts);
});
test("both Atlas builds offer old notes and fall back to models for retired studios", () => {
  for (const hosted of [false, true]) {
    expect(readStudio("#studio=notes", hosted)).toBe("notes");
    for (const page of ["npcs", "quests", "assembly", "station"])
      expect(readStudio("#studio=" + page, hosted)).toBe("models");
    expect(readStudio("#studio=ships", hosted)).toBe(
      hosted ? "ships" : "models",
    );
  }
});
