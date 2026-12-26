/** Stock keys belong to quantity maps (bills, bins, belts and work in progress).
 * The catalogue, item pins and tags always use the original definition id.
 * A bare key is the existing on-disk representation of ordinary stock. */
export const gradedMaterial = (id: string) =>
  /^(?:(?:iron|nickel|copper|titanium)-ore|(?:iron|nickel)-ingot|copper-cathode|titanium-sponge|phase-quartz(?:-lattice)?|charged-crystal|barrel|metal-frame)$/.test(
    id,
  );

export function stockKey(id: string, grade = 1) {
  if (grade === 1) return id;
  if (!gradedMaterial(id) || (grade !== 2 && grade !== 3))
    throw Error("Invalid material grade");
  return id + "#G" + grade;
}
export const itemKey = (item: { definitionId: string; grade?: number }) =>
  stockKey(item.definitionId, item.grade);
export function stockGrade(key: string) {
  return key.endsWith("#G2") ? 2 : key.endsWith("#G3") ? 3 : 1;
}
export const stockId = (key: string) =>
  stockGrade(key) === 1 ? key : key.slice(0, -3);
export const gradeMark = (id: string, grade = stockGrade(id)) =>
  gradedMaterial(stockId(id)) ? " · G" + grade : "";

/** Resolve requirements from highest to lowest so a substitution never uses
 * stock needed by a stricter line. The input maps remain untouched. */
export function allocateStock(
  held: Readonly<Record<string, number>>,
  bill: Readonly<Record<string, number>>,
  allowBetter: boolean,
) {
  const used: Record<string, number> = {},
    missing: Record<string, number> = {};
  for (const key of Object.keys(bill).sort(
    (a, b) => stockGrade(b) - stockGrade(a),
  )) {
    let left = bill[key];
    const id = stockId(key),
      min = stockGrade(key);
    const max = allowBetter && gradedMaterial(id) ? 3 : min;
    for (let g: number = min; left > 0 && g <= max; g++) {
      const from = stockKey(id, g);
      const n = Math.min(left, (held[from] ?? 0) - (used[from] ?? 0));
      if (n > 0) {
        used[from] = (used[from] ?? 0) + n;
        left -= n;
      }
    }
    if (left > 0) missing[key] = left;
  }
  return { used, missing };
}
