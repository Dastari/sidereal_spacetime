/**
 * Joins the list and the check of all sides into one row for each family, for
 * the page "Art/Asset Check" of the wiki.
 *   npx tsx scripts/asset-check/table.ts LIST.json SIDES.json FOLDER [SHEETS]
 * Writes FOLDER/families.json (one row for each family) and FOLDER/files.json
 * (the models and files behind each family).
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { MACHINE } from "./folders";
import type { Finding } from "./models";
import type { Row } from "./list";

const [list, sides, folder, sheets] = process.argv.slice(2) as [
  string,
  string,
  string,
  string?,
];
/** On which picture sheet a model is, and under which number. */
const pictures = new Map<string, [string, number]>();
for (const file of sheets ? readdirSync(sheets).sort() : []) {
  // The first sheets are only samples of the later ones.
  if (!/^\d\d-(?!t)/.test(file)) continue;
  for (const { name, entries } of JSON.parse(
    readFileSync(`${sheets}/${file}`, "utf8"),
  ) as {
    name: string;
    entries?: { id: string; label?: string; from: string }[];
  }[])
    for (const [i, { id: own, label, from }] of (entries ?? []).entries())
      for (const id of [
        from === "fleet" || label?.startsWith(MACHINE)
          ? label!
          : from === "belt"
            ? `belt.${own}`
            : own,
      ])
        if (!pictures.has(id))
          pictures.set(id, [name.replace(/^\d\d-/, ""), i + 1]);
}
const { rows, made } = JSON.parse(readFileSync(list, "utf8")) as {
  rows: Row[];
  made: string;
};
const findings = new Map<string, Finding>(
  (JSON.parse(readFileSync(sides, "utf8")) as Finding[]).map((f) => [f.id, f]),
);
const groups = new Map<string, Row[]>();
for (const row of rows) {
  const key = `${row.kind}/${row.family}`;
  (groups.get(key) ?? groups.set(key, []).get(key)!).push(row);
}
const round = (v: number) => Math.round(v * 100);
const families = [...groups].map(([key, all]) => {
  const count = (use: Row["use"]) => all.filter((r) => r.use === use).length,
    live = all.filter((r) => r.use === "used" || r.use === "ready"),
    seen = live.length ? live : all,
    near = seen.flatMap((r) => r.near ?? []),
    checked = seen.flatMap(
      (r) =>
        findings.get(r.item && !findings.has(r.id) ? `item.${r.item}` : r.id) ??
        [],
    ),
    open = checked
      .filter((f) => f.open.length)
      .sort((a, b) => b.open[0]![1] - a.open[0]![1]);
  return {
    key,
    kind: all[0]!.kind,
    family: all[0]!.family,
    title: all[0]!.title,
    models: all.length,
    used: count("used"),
    ready: count("ready"),
    old: count("old"),
    none: count("none"),
    station: live.reduce((n, r) => n + (r.placed?.station ?? 0), 0),
    ships: live.reduce((n, r) => n + (r.placed?.ships ?? 0), 0),
    where: [...new Set(live.flatMap((r) => r.where))].sort(),
    near: near.length ? [Math.min(...near), Math.max(...near)] : undefined,
    withoutFar: seen.filter((r) => r.far === 0).length || undefined,
    checked: checked.length,
    fixed: checked.find((f) => f.covered)?.covered,
    open: open.map((f) => ({
      id: f.id,
      sides: f.open.map(([side, share]) => `${side} ${round(share)}%`),
      farOnly: f.farOnly,
      station: seen.find((r) => r.id === f.id)?.placed?.station ?? 0,
      ships: seen.find((r) => r.id === f.id)?.placed?.ships ?? 0,
    })),
    pictures: seen
      .flatMap((r) =>
        [
          pictures.get(r.item && !r.id.startsWith("prop.") ? r.item : r.id) ??
            [],
        ].filter((at) => at.length),
      )
      .slice(0, 3),
    pivot: checked.flatMap((f) => (f.pivot ? [`${f.id}: ${f.pivot}`] : [])),
    ports: checked.flatMap((f) => (f.ports ? [`${f.id}: ${f.ports}`] : [])),
  };
});
writeFileSync(
  `${folder}/families.json`,
  `{"made":"${made}","families":[\n${families.map((f) => JSON.stringify(f)).join(",\n")}\n]}\n`,
);
writeFileSync(
  `${folder}/files.json`,
  `{\n${[...groups]
    .map(([key, all]) => {
      const files = new Map<string, string[]>();
      for (const r of all)
        for (const file of r.files)
          (files.get(file) ?? files.set(file, []).get(file)!).push(
            r.use === "used" ? r.id : `${r.id} (${r.use})`,
          );
      return `${JSON.stringify(key)}: ${JSON.stringify(Object.fromEntries(files))}`;
    })
    .join(",\n")}\n}\n`,
);
console.log(
  families.length,
  "families,",
  rows.length,
  "models,",
  families.reduce((n, f) => n + f.open.length, 0),
  "open",
);
