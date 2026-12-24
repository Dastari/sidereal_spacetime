import type { DeveloperInspectorPage } from "@sidereal/canvas-ui/developer";
import type { PropertyField, PropertyGroup } from "@sidereal/canvas-ui/kit";
import {
  DEVELOPER_GLANCE,
  DEVELOPER_PAGES,
  developerPageOf,
  type DeveloperKind,
  isBookkeeping,
  readableColumn,
  readableName,
  readableValue,
} from "@sidereal/sim/developer-inspect";
import type { InspectAnswer } from "./answers";

export const EVERYTHING = "everything";
type Row = InspectAnswer["tables"][number]["rows"][number];
/** More rows than this are one line each. The page with everything shows them in full. */
const IN_FULL = 3;
const LINES = 40;
const ROWS = 200;

const fact = (
  id: string,
  column: string,
  value: unknown,
  now: bigint,
): PropertyField => ({
  id,
  label: readableColumn(column),
  kind: "fact",
  value: inWords(column, value, now),
});
const inWords = (column: string, value: unknown, now: bigint) => {
  const { text, unit } = readableValue(column, value, now);
  return unit ? `${text}${/^[%°]/.test(unit) ? "" : " "}${unit}` : text;
};
/** The few things people ask first, from whatever tables they are stored in. */
function atAGlance(
  kind: DeveloperKind,
  answer: InspectAnswer,
  now: bigint,
): PropertyGroup | undefined {
  const fields = DEVELOPER_GLANCE[kind].flatMap((line): PropertyField[] => {
    const stored = answer.tables.find(({ table }) => table === line.table),
      row = stored?.rows[0];
    if (!stored || !row || !(line.column in row)) return [];
    const value = row[line.column],
      other = line.speed ? row[line.speed] : line.of ? row[line.of] : undefined;
    return [
      {
        id: `glance:${line.label}`,
        label: line.label,
        kind: "fact",
        value: line.count
          ? String(stored.total)
          : line.speed
            ? inWords("vx", Math.hypot(Number(value), Number(other)), now)
            : line.of
              ? `${readableValue(line.column, value, now).text} of ${inWords(line.of, other, now)}`
              : typeof value === "string" && /^[a-z][a-z-]*$/.test(value)
                ? readableName(value)
                : inWords(line.column, value, now),
      },
    ];
  });
  return fields.length
    ? { id: "glance", title: "At a glance", fields }
    : undefined;
}
const NAMES = [
  ...["name", "label", "title", "definitionId", "kind"],
  ...["objectId", "id", "key"],
];
/** What a row is called: its name when it has one, or else the end of its ID. */
export function rowName(row: Row, subject: string): string {
  for (const column of NAMES) {
    const value = row[column];
    if (typeof value !== "string" || !value || value === subject) continue;
    const own = value.startsWith(subject) ? value.slice(subject.length) : value;
    return own.length > 40
      ? "…" + own.slice(-24)
      : readableName(own.replace(/^[:|/]/, ""));
  }
  return "Entry";
}
/** Three values that say most about a row, without its names and IDs. */
function inShort(row: Row, now: bigint) {
  return Object.entries(row)
    .filter(
      ([column, value]) =>
        !/id$|^key$|name|json$|owner/i.test(column) &&
        value !== null &&
        value !== undefined &&
        value !== "",
    )
    .slice(0, 3)
    .map(([column, value]) => {
      const { text, unit } = readableValue(column, value, now);
      return `${readableColumn(column).toLowerCase()} ${text}${unit ? " " + unit : ""}`;
    })
    .join(", ");
}
const inFull = (
  table: string,
  title: string,
  row: Row,
  i: number,
  now: bigint,
) =>
  ({
    id: `${table}:${i}`,
    title,
    fields: Object.entries(row)
      // What the server needs for itself stands below what it is about.
      .sort(([a], [b]) => Number(isBookkeeping(a)) - Number(isBookkeeping(b)))
      .map(([column, value]) =>
        fact(`${table}:${i}:${column}`, column, value, now),
      ),
  }) satisfies PropertyGroup;

/** Everything about the selected thing, sorted by what it is about. */
export function inspectorPages(
  answer: InspectAnswer,
  kind: DeveloperKind,
  subject: string,
  whole: {
    /** The table that is read in full, and what came back. */
    readonly table?: string;
    readonly answer?: InspectAnswer;
    readonly choose: (table: string) => void;
  },
): DeveloperInspectorPage[] {
  const now = BigInt(answer.micros),
    glance = atAGlance(kind, answer, now),
    groups = new Map<string, PropertyGroup[]>(glance && [["main", [glance]]]),
    // Tables the summary names say most; the others follow as they are.
    leads = [...new Set(DEVELOPER_GLANCE[kind].map(({ table }) => table))],
    rank = (table: string) => (leads.indexOf(table) + 1 || Infinity) as number;
  for (const { table, total, rows } of [...answer.tables].sort((a, b) =>
    rank(a.table) === rank(b.table) ? 0 : rank(a.table) - rank(b.table),
  )) {
    const page = developerPageOf(table),
      title = readableName(table),
      list = groups.get(page) ?? [];
    groups.set(page, list);
    if (rows.length <= IN_FULL)
      rows.forEach((row, i) =>
        list.push(
          inFull(
            table,
            rows.length > 1 ? `${title}: ${rowName(row, subject)}` : title,
            row,
            i,
            now,
          ),
        ),
      );
    else
      list.push({
        id: table,
        title: `${title} (${total})`,
        fields: rows.slice(0, LINES).map((row, i) => ({
          id: `${table}:${i}`,
          label: rowName(row, subject),
          kind: "fact",
          value: inShort(row, now),
        })),
      });
  }
  const pages: DeveloperInspectorPage[] = DEVELOPER_PAGES.flatMap(
    ([id, label]) =>
      groups.has(id) ? [{ id, label, groups: groups.get(id)! }] : [],
  );
  const table = whole.table ?? answer.tables[0]?.table;
  if (!table) return pages;
  const read = whole.answer?.tables.find((t) => t.table === table),
    rows = (read ?? answer.tables.find((t) => t.table === table))?.rows ?? [],
    count = answer.tables.find((t) => t.table === table)?.total ?? rows.length;
  pages.push({
    id: EVERYTHING,
    label: "All data",
    count: answer.tables.length,
    groups: [
      {
        id: "table",
        title: "Stored in",
        fields: [
          {
            id: "table",
            label: "Table",
            kind: "choice",
            value: table,
            options: answer.tables.map((t) => ({
              value: t.table,
              label: `${readableName(t.table)} (${t.total})`,
            })),
            onChange: whole.choose,
          },
          ...(rows.length > ROWS || count > rows.length
            ? [
                {
                  id: "shown",
                  label: "Shown",
                  kind: "fact" as const,
                  value: `${Math.min(ROWS, rows.length)} of ${count}`,
                },
              ]
            : []),
          ...(answer.unread.length
            ? [
                {
                  id: "unread",
                  label: "Too large to search",
                  kind: "fact" as const,
                  value: answer.unread.map(readableName).join(", "),
                },
              ]
            : []),
        ],
      },
      ...rows
        .slice(0, ROWS)
        .map((row, i) => inFull(table, rowName(row, subject), row, i, now)),
    ],
  });
  return pages;
}
