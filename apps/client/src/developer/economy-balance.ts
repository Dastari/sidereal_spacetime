import type {
  DefinitionColumn,
  DefinitionLine,
} from "@sidereal/canvas-ui/developer";
import type { EconomyFactors } from "@sidereal/content/economy-factors";
import {
  AGES,
  economyBalance,
  type BalanceRow,
} from "@sidereal/sim/economy-balance";
import type { EconomyAnswer } from "@sidereal/sim/economy-edit";

export const balanceColumns: DefinitionColumn[] = [
  { id: "unit", title: "Unit", width: 78, choice: true },
  ...AGES.map((h) => ({
    id: String(h),
    title: h ? h + " h" : "Start",
    number: true,
    // Later pairs include the largest savings. Keep all four in reach beside the form.
    width: h === 60 ? 140 : h === 20 ? 126 : 116,
  })),
  { id: "note", title: "Assumption", width: 306 },
];
export const balanceSections = [
  "Income",
  "Costs",
  "Goals",
  "Skills",
  "Jobs",
  "Technology",
];
function section(row: BalanceRow) {
  if (row.id.startsWith("study:")) return "Technology";
  if (row.id.startsWith("quest:") || row.id.startsWith("xp:quest:"))
    return "Jobs";
  if (row.unit === "h left") return "Goals";
  if (row.unit === "cost/h") return "Costs";
  if (row.unit === "level" || row.unit === "XP/h" || row.unit === "points/h")
    return "Skills";
  return "Income";
}
const values = (row: BalanceRow) =>
  Object.fromEntries(AGES.map((age, i) => [age, row.values[i]]));
export function balanceLines(answer: EconomyAnswer, next?: EconomyFactors) {
  const current = economyBalance(answer);
  const before = new Map(current.map((row) => [row.id, row]));
  const rows = next ? economyBalance({ ...answer, factors: next }) : current;
  return rows.map((row): DefinitionLine => {
    const old = before.get(row.id);
    const changed = old && row.values.some((n, i) => n !== old.values[i]);
    return {
      id: row.id,
      name: row.name,
      ...(row.id === "wallet" && { decimals: 0 }),
      values: {
        section: section(row),
        ...values(row),
        note: row.note,
        unit: row.unit,
        setting: row.setting,
      },
      ...(changed && { before: values(old) }),
      state: changed
        ? { label: "New", tone: "warning" }
        : row.note.startsWith("Closed")
          ? { label: "Closed", tone: "neutral" }
          : row.values.some((n) => n !== undefined && n < 0)
            ? { label: "Loss", tone: "warning" }
            : { label: "Estimate", tone: "neutral" },
    };
  });
}
