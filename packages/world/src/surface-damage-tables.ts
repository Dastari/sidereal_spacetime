import { table, t, type Infer } from "spacetimedb/server";

const impact = t.object("SurfaceImpact", {
  targetId: t.string(),
  kind: t.string(),
  weaponId: t.string(),
  x: t.f64(),
  y: t.f64(),
  z: t.f64(),
  nx: t.f64(),
  ny: t.f64(),
  nz: t.f64(),
  hits: t.u16(),
  atMs: t.f64(),
  expiresMs: t.f64(),
});
const fields = {
  id: t.string().primaryKey(),
  shipId: t.string(),
  deckId: t.string(),
  roomId: t.string(),
  side: t.string(),
  marks: t.array(impact),
  panes: t.array(impact),
};
export const surfaceDamageProjection = t.row("SurfaceDamageSeen", fields);
/** A private index of open passages keeps movement and pressure independent of cosmetic changes. */
export const surfaceDamage = table(
  {
    name: "surface_damage",
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      {
        accessor: "by_visible_frame",
        algorithm: "btree",
        columns: ["visibleFrame"],
      },
      { accessor: "by_open", algorithm: "btree", columns: ["openFrame"] },
      { accessor: "by_due", algorithm: "btree", columns: ["dueMs"] },
    ],
  },
  {
    ...fields,
    visibleFrame: t.string(),
    openFrame: t.string(),
    dueMs: t.f64(),
    gaps: t.array(
      t.object("SurfaceOpening", {
        targetId: t.string(),
        edgeId: t.string(),
        roomA: t.string(),
        roomB: t.string(),
        ax: t.f64(),
        ay: t.f64(),
        bx: t.f64(),
        by: t.f64(),
        sillM: t.f64(),
      }),
    ),
  },
);
/** The last published snapshot per hull side. Viewers never subscribe to incoming
 * exterior hits, so separate fire commands cannot invalidate every viewer's marks. */
export const hullMarksShown = table(
  {
    name: "hull_marks_shown",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    side: t.string(),
    marks: t.array(impact),
  },
);
export type SurfaceRow = Infer<typeof surfaceDamage.rowType>;
export type PaneGap = SurfaceRow["gaps"][number];
export function openGaps(
  db: {
    surfaceDamage?: { by_open: { filter(key: string): Iterable<SurfaceRow> } };
  },
  shipId: string,
  deckId?: string,
) {
  const gaps: PaneGap[] = [];
  if (shipId)
    for (const row of db.surfaceDamage?.by_open.filter(shipId) ?? [])
      if (!deckId || row.deckId === deckId) gaps.push(...row.gaps);
  return gaps;
}

/** All surface-damage rows on one ship or station deck, using `by_visible_frame` when present. */
export function deckSurfaceRows(
  db: {
    surfaceDamage?: {
      by_visible_frame?: { filter(key: string): Iterable<SurfaceRow> };
      by_ship?: { filter(key: string): Iterable<SurfaceRow> };
    };
  },
  shipId: string,
  deckId: string,
): Iterable<SurfaceRow> {
  const table = db.surfaceDamage;
  if (!table || !shipId || !deckId) return [];
  if (table.by_visible_frame)
    return table.by_visible_frame.filter(JSON.stringify([shipId, deckId]));
  const rows: SurfaceRow[] = [];
  for (const row of table.by_ship?.filter(shipId) ?? [])
    if (row.deckId === deckId) rows.push(row);
  return rows;
}
