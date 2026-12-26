import { beforeEach, describe, expect, it, vi } from "vitest";
import { shippedMachineNumbers } from "@sidereal/content/machine-numbers";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import type { DefinitionFormProps } from "@sidereal/canvas-ui/developer";
import type {
  DefinitionDetail,
  DefinitionKindRow,
  DefinitionRow,
} from "@sidereal/sim/developer-definitions";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import { createDefinitionsRoom, type DefinitionCalls } from "./definitions";
import {
  gameItemSources,
  sourceGroup,
  sourceWarning,
  sourceWords,
  type SourceTable,
} from "./sources";

/** The kit draws nothing here: what counts is what the room says and what it asks the server. */
vi.mock("@sidereal/canvas-ui/developer", () => {
  const drawn = (key: string) => (ui: Record<string, unknown>) => {
    const made = {
      open: vi.fn(),
      close: vi.fn(),
      draw: (...args: unknown[]) => {
        ui[key] = args.at(-1);
      },
    };
    return made;
  };
  return {
    createDeveloperDefinitions: drawn("view"),
    createDeveloperReview: drawn("review"),
    createDeveloperNameDialog: drawn("naming"),
  };
});
vi.mock("@sidereal/canvas-ui/crew-figure", () => ({
  createCrewFigure: () => ({ draw: vi.fn(), release: vi.fn() }),
}));

const [GUN, SECOND] = Object.keys(LAB_WEAPONS) as [string, string];
const values = (id: string) =>
  JSON.parse(stableStringify(LAB_WEAPONS[id])) as Record<string, unknown>;

/** A server that keeps one draft for each definition and refuses what is out of date. */
function bench(
  o: {
    may?: DefinitionKindRow["may"];
    storage?: Map<string, string>;
    sources?: SourceTable;
    kind?: DefinitionKindRow["kind"];
    shipped?: Readonly<Record<string, unknown>>;
  } = {},
) {
  const storage = o.storage ?? new Map<string, string>(),
    shipped = o.shipped ?? {
      [GUN]: LAB_WEAPONS[GUN],
      [SECOND]: LAB_WEAPONS[SECOND],
    };
  const rows = Object.entries(shipped).map(([id, payload]): DefinitionRow => ({
    ...{ id, revision: "0", latest: 1, current: 1 },
    published: stableStringify(payload),
  }));
  const at = (id: string) => rows.findIndex((r) => r.id === id);
  const current = (id: string, expected: bigint) => {
    const row = rows[at(id)];
    if (BigInt(row?.revision ?? 0) !== expected)
      throw Error("SenderError: Somebody else changed it");
    return row;
  };
  const past: DefinitionDetail["past"][number][] = [
    {
      ...{ revision: 1, retired: false, by: "The game", micros: "0" },
      payload: rows[0]!.published!,
    },
  ];
  const calls = {
    definitionKinds: vi.fn(async () =>
      JSON.stringify([
        {
          kind: o.kind ?? "weapon",
          may: o.may ?? [
            "definition.read",
            "definition.write",
            "definition.publish",
          ],
          count: 2,
          drafts: 0,
        },
      ] satisfies DefinitionKindRow[]),
    ),
    definitions: vi.fn(async () => JSON.stringify(rows)),
    definition: vi.fn(async () => JSON.stringify({ past, uses: { 1: 4 } })),
    saveDefinition: vi.fn(async (a: any) => {
      const row = current(a.definitionId, a.expectedRevision),
        next = {
          ...(row ?? { id: a.definitionId, latest: 0, current: 0 }),
          revision: String(a.expectedRevision + 1n),
          draft: a.payloadJson,
          draftSha256: "sha",
          draftFrom: row?.current,
        };
      if (row) rows[at(row.id)] = next;
      else rows.push(next);
    }),
    discardDefinition: vi.fn(async (a: any) => {
      const row = current(a.definitionId, a.expectedRevision)!;
      rows[at(row.id)] = {
        ...{ id: row.id, latest: row.latest, current: row.current },
        ...{ published: row.published, revision: `${+row.revision + 1}` },
      };
    }),
    publishDefinition: vi.fn(async (a: any) => {
      const row = current(a.definitionId, a.expectedRevision)!,
        latest = row.latest + 1;
      past.unshift({ ...past[0]!, revision: latest, payload: row.draft! });
      rows[at(row.id)] = {
        ...{ id: row.id, latest, current: latest, published: row.draft },
        revision: `${+row.revision + 1}`,
      };
    }),
    retireDefinition: vi.fn(async () => {}),
  };
  const ui = { invalidate: vi.fn() } as any,
    live = vi.fn(),
    choose = vi.fn();
  const room = createDefinitionsRoom(ui, {
    ask: async <T>(q: (c: DefinitionCalls) => Promise<string>) =>
      JSON.parse(await q(calls)) as T,
    ...{ live, choose, sources: o.sources },
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => void storage.set(k, v),
      removeItem: (k) => void storage.delete(k),
    },
  });
  const draw = () => {
    room.draw({ x: 0, y: 0, w: 1200, h: 700 });
    return ui.view as {
      columns: { id: string }[];
      lines: {
        id: string;
        name: string;
        state: { label: string };
        values: Record<string, unknown>;
      }[];
      select: (id?: string) => void;
      add?: { run: () => void };
      form?: DefinitionFormProps;
    };
  };
  const field = (label: string) =>
    draw()
      .form!.groups.flatMap((g) => g.fields)
      .find((p) => p.label === label) as any;
  return { room, ui, rows, calls, live, choose, draw, field, storage, past };
}
type Bench = ReturnType<typeof bench>;
const settle = () => vi.advanceTimersByTimeAsync(1000);
const start = async (b: Bench, id = GUN) => {
  b.room.open();
  await settle();
  b.draw().select(id);
  await settle();
};
const type = (b: Bench, label: string, value: unknown) =>
  b.field(label).onChange(value);
const review = async (b: Bench) => {
  b.draw();
  b.ui.review.accept();
  await settle();
};
beforeEach(() => {
  vi.useFakeTimers();
});

describe("the room for definitions", () => {
  it("is not there for somebody without a grant", async () => {
    const b = bench();
    b.calls.definitionKinds.mockResolvedValue("[]");
    b.room.open();
    await settle();
    expect(b.room.any()).toBe(false);
    expect(b.calls.definitions).not.toHaveBeenCalled();
  });
  it("only reads with the right to read", async () => {
    const b = bench({ may: ["definition.read"] });
    await start(b);
    const { form, add } = b.draw();
    expect(add).toBeUndefined();
    expect(form!.publish).toBeUndefined();
    expect(b.field("Damage")).toMatchObject({ disabled: true });
  });
  it("saves what was typed as a draft, once", async () => {
    const b = bench(),
      { damage } = values(GUN) as { damage: number };
    await start(b);
    type(b, "Damage", damage + 1);
    type(b, "Damage", damage + 2);
    expect(b.calls.saveDefinition).not.toHaveBeenCalled();
    await settle();
    expect(b.calls.saveDefinition).toHaveBeenCalledTimes(1);
    expect(JSON.parse(b.rows[0]!.draft!)).toMatchObject({ damage: damage + 2 });
    expect(b.draw().form!.changes).toEqual([
      expect.objectContaining({ label: "Damage", delta: "+2" }),
    ]);
    // Undo takes it all back, and then there is no draft any more.
    b.room.steps().undo!.run();
    b.room.steps().undo!.run();
    await settle();
    expect(b.rows[0]!.draft).toBeUndefined();
    b.room.steps().redo!.run();
    await settle();
    expect(JSON.parse(b.rows[0]!.draft!)).toMatchObject({ damage: damage + 1 });
  });
  it("stores a copy from the project's files before it publishes it", async () => {
    const b = bench(),
      copy = stableStringify({ ...values(GUN), damage: 77 });
    // The server offers it as a draft and has no row of its own yet.
    b.rows[0] = { ...b.rows[0]!, draft: copy };
    await start(b);
    expect(b.draw().form!.discard).toBeUndefined();
    expect(b.calls.saveDefinition).not.toHaveBeenCalled();
    b.draw().form!.publish!.run();
    await review(b);
    expect(b.calls.saveDefinition).toHaveBeenCalledTimes(1);
    expect(b.rows[0]).toMatchObject({ published: copy, current: 2 });
  });
  it("keeps what cannot be saved over a reload, and says why", async () => {
    const b = bench();
    await start(b);
    type(b, "Damage", -5);
    await settle();
    expect(b.calls.saveDefinition).not.toHaveBeenCalled();
    expect(b.draw().form!.problems.join()).toMatch(/Damage/);
    expect(b.draw().form!.publish!.blocked).toBeTruthy();
    const again = bench({ storage: b.storage });
    await start(again);
    expect(again.field("Damage").value).toBe(-5);
  });
  it("publishes the draft that was looked at, and offers the change of what exists", async () => {
    const b = bench(),
      { damage } = values(GUN) as { damage: number };
    await start(b);
    expect(
      b.draw().form!.tools.some((t) => "id" in t && t.id === "bring"),
    ).toBe(false);
    type(b, "Damage", damage + 4);
    await settle();
    b.draw().form!.publish!.run();
    b.draw();
    expect(b.ui.review.plan.lines.join("\n")).toMatch(
      /Damage: .* → .*\n.*\nThe 4 that exist stay/,
    );
    await review(b);
    expect(b.calls.publishDefinition).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 1n }),
    );
    expect(b.rows[0]).toMatchObject({ latest: 2, current: 2 });
    const bring = b
      .draw()
      .form!.tools.find((t) => "id" in t && t.id === "bring") as any;
    expect(bring.label).toBe("Change 4 that exist to revision 2");
    bring.action();
    expect(b.live.mock.calls[0]![0]).toEqual({
      ...{ do: "revise", kind: "weapon", id: GUN, revision: 2 },
    });
  });
  it("changes a machine for all that stand, and makes no new ones", async () => {
    const b = bench({
      ...{ kind: "facility", sources: gameItemSources() },
      shipped: { smelter: shippedMachineNumbers("smelter") },
    });
    await start(b, "smelter");
    const { add, columns, lines, form } = b.draw();
    expect(add).toBeUndefined();
    expect(columns.map(({ id }) => id)).not.toContain("source");
    expect(lines[0]).toMatchObject({ name: "Smelter", values: { speed: 1 } });
    expect(form!.tools.some((t) => "id" in t && t.id === "copy")).toBe(false);
    type(b, "Room for goods", 1);
    await settle();
    expect(b.draw().form!.problems.join()).toMatch(/largest batch/);
    type(b, "Room for goods", 128);
    type(b, "Speed", 1.5);
    await settle();
    b.draw().form!.publish!.run();
    b.draw();
    expect(b.ui.review.plan.lines.join("\n")).toMatch(
      /Speed: .*\nRoom for goods: .*\nThe 4 that stand work by it at once/,
    );
  });
  it("keeps what was typed when somebody else saved in between", async () => {
    const b = bench(),
      { damage } = values(GUN) as { damage: number };
    await start(b);
    b.rows[0] = { ...b.rows[0]!, revision: "7" };
    type(b, "Damage", damage + 1);
    await settle();
    expect(b.draw().form!.problems[0]).toMatch(/Not saved: Somebody else/);
    expect(b.field("Damage").value).toBe(damage + 1);
    type(b, "Damage", damage + 2);
    await settle();
    expect(b.rows[0]!.revision).toBe("8");
  });
  it("starts a new one as a copy", async () => {
    const b = bench();
    await start(b);
    (
      b.draw().form!.tools.find((t) => "id" in t && t.id === "copy") as any
    ).action();
    b.draw();
    b.ui.naming.change("My New Gun");
    b.draw();
    expect(b.ui.naming.value).toBe("my-new-gun");
    b.ui.naming.accept();
    await settle();
    expect(b.rows[2]).toMatchObject({ id: "my-new-gun", latest: 0 });
    expect(b.draw().lines.at(-1)!.state.label).toBe("New");
  });
  it("offers the earlier revisions", async () => {
    const b = bench();
    b.past.unshift({
      ...{ revision: 2, retired: false, by: "Admin", micros: "9" },
      payload: b.rows[0]!.published!,
    });
    b.rows[0] = { ...b.rows[0]!, revision: "3", latest: 2, current: 2 };
    await start(b);
    (
      b.draw().form!.tools.find((t) => "id" in t && t.id === "revisions") as any
    ).action();
    const items = b.choose.mock.calls[0]![1] as {
      id: string;
      run: () => void;
    }[];
    expect(items.map((i) => i.id)).toEqual([
      ...["use-2", "use-1", "retire-2", "retire-1"],
    ]);
    items[3]!.run();
    await review(b);
    expect(b.calls.retireDefinition).toHaveBeenCalledWith(
      expect.objectContaining({ revision: 1n, expectedRevision: 3n }),
    );
  });
  it("says where a thing comes from, and warns before publishing one from nowhere", async () => {
    const sources: SourceTable = {
      of: ({ id }) =>
        id === GUN
          ? [
              {
                ...{ kind: "made", facility: "fabricator_sm", seconds: 6 },
                ...{ output: 1, inputs: { "iron-ingot": 2 } },
              },
            ]
          : [],
      hasOrigin: ({ id }) => id === GUN,
      itemName: () => "Iron ingot",
      shopName: (id) => id,
    };
    const b = bench({ sources });
    await start(b);
    expect(b.draw().columns.map(({ id }) => id)).toContain("source");
    expect(
      Object.fromEntries(b.draw().lines.map((l) => [l.id, l.values.source])),
    ).toEqual({ [GUN]: "Made", [SECOND]: "None" });
    expect(b.field("Made in").value).toBe("Parts fabricator, 1 in 6 s");
    expect(b.field("Needs").value).toBe("2 × IRON INGOT");
    for (const [id, warned] of [
      [GUN, false],
      [SECOND, true],
    ] as const) {
      b.draw().select(id);
      await settle();
      expect(!!b.field("No source")).toBe(warned);
      type(b, "Damage", 77);
      await settle();
      b.draw().form!.publish!.run();
      b.draw();
      expect(/Give it a source/.test(b.ui.review.plan.warnings.join())).toBe(
        warned,
      );
      // It warns; it does not stand in the way.
      expect(b.ui.review.plan.blocked).toBeUndefined();
      b.ui.review.closed();
    }
  });
  it("tells a shop with a reason from one without", () => {
    const shop = { kind: "shop", shops: ["armoury"] } as const,
      found = { kind: "found", where: "Wrecks" } as const,
      names = { itemName: String, shopName: String };
    expect(sourceWords([shop])).toBe("Shop only");
    expect(sourceWords([shop, found])).toBe("Found, Shop");
    const labels = (...a: Parameters<typeof sourceGroup>) =>
      sourceGroup(...a).fields.map((f) => f.label);
    expect(labels([{ ...shop, reason: "Later" }], undefined, names)).toEqual([
      "Sold by",
      "Why only there",
    ]);
    expect(labels([shop], sourceWarning([shop]), names)).toEqual([
      "No source",
      "Sold by",
    ]);
  });
  it("reads real economy sources from #1077 and warns on a new item with no source", async () => {
    const sources = gameItemSources();
    const b = bench({ sources });
    await start(b);
    expect(b.draw().columns.map(({ id }) => id)).toContain("source");
    expect(b.draw().lines[0]!.values.source).not.toBe("None");
    expect(b.field("No source")).toBeUndefined();
    expect(b.field("Made in")?.value ?? b.field("Found")?.value).toBeTruthy();
    // Copy to a brand-new ID that has no recipe, mining, loot, or shop entry.
    (
      b.draw().form!.tools.find((t) => "id" in t && t.id === "copy") as any
    ).action();
    b.draw();
    b.ui.naming.change("Unsourced Prototype");
    b.draw();
    b.ui.naming.accept();
    await settle();
    expect(
      b.draw().lines.find((l) => l.id === "unsourced-prototype")?.values.source,
    ).toBe("None");
    expect(b.field("No source")?.value).toMatch(/Nothing makes it/);
    b.draw().form!.publish!.run();
    b.draw();
    expect(b.ui.review.plan.warnings.join()).toMatch(/Give it a source/);
    expect(b.ui.review.plan.blocked).toBeUndefined();
  });
});
