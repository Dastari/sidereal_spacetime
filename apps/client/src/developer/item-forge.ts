/**
 * What copies of an item get (#876): the points its level gives, how a quality shares them out, and
 * copies to look at. Points are never typed in: a roll spends exactly the budget of its level and
 * slot, so no item can be better than its level. What an author can get wrong are the values of a
 * weapon itself, and those are shown beside the weapons there are.
 */
import { nameText, type PropertyGroup } from "@sidereal/canvas-ui/kit";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { ItemRollView } from "@sidereal/content/item-presentation";
import {
  ITEM_LEVELS,
  ITEM_QUALITIES,
  ITEM_STATS,
  uniqueQuality,
  type ItemQuality,
  type ItemStat,
} from "@sidereal/content/item-rolls";
import { rollModelOf } from "@sidereal/content/roll-models";
import {
  LAB_WEAPONS,
  weaponMode,
  type WeaponDefinition,
} from "@sidereal/content/weapons";
import { drawItem, rollBudget, statFigure } from "@sidereal/sim/item-rolls";

type Rect = { x: number; y: number; w: number; h: number };
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const figure = (stat: ItemStat, points: number) =>
  `${statFigure(stat, points)}${ITEM_STATS[stat].unit}`;

/** Damage in one second of steady fire, from a full magazine and with the reload in it. */
export function weaponStrength(w: WeaponDefinition) {
  const hit = w.damage * (w.pellets ?? 1),
    shots = w.shotCost > 0 ? Math.floor(w.capacity / w.shotCost) : 0;
  if (!(w.cooldownMs > 0)) return 0;
  return w.reloadMs && shots
    ? (hit * shots * 1000) / (shots * w.cooldownMs + w.reloadMs)
    : (hit * 1000) / w.cooldownMs;
}
/** The other weapons that fire the same way, without the test of being one of them. */
export function besideOthers(id: string, w: WeaponDefinition) {
  const mode = weaponMode(w),
    others = Object.entries(LAB_WEAPONS)
      .filter(([other, o]) => other !== id && weaponMode(o) === mode)
      .map(([, o]) => weaponStrength(o))
      .sort((a, b) => a - b),
    mine = weaponStrength(w);
  if (!others.length) return undefined;
  const low = others[0]!,
    high = others.at(-1)!;
  return {
    ...{ mode, mine, low, high, count: others.length },
    warning:
      mine > high * 1.05
        ? `It does ${Math.round((mine / high - 1) * 100)}% more damage in a second than the strongest ${mode} weapon`
        : mine < low * 0.95
          ? `It does less damage in a second than the weakest ${mode} weapon`
          : undefined,
  };
}

export function createItemForge(ui: { invalidate(): void }) {
  let level = 1,
    quality: ItemQuality = "common",
    copy = 1;
  const modelOf = (d: InventoryDefinition, w?: WeaponDefinition) =>
    rollModelOf(d, w ?? LAB_WEAPONS[d.id]);
  const qualityOf = (id: string) => uniqueQuality(id) ?? quality;
  return {
    another() {
      copy++;
      ui.invalidate();
    },
    /** A copy as somebody could find it. The same number always gives the same one. */
    copy(
      d: InventoryDefinition,
      w?: WeaponDefinition,
    ): ItemRollView | undefined {
      const m = modelOf(d, w);
      return (
        m && {
          ...drawItem(
            m,
            `sample:${d.id}:${copy}`,
            level,
            "found",
            qualityOf(d.id),
          ),
          makerName: "",
        }
      );
    },
    group(d: InventoryDefinition, w?: WeaponDefinition): PropertyGroup {
      const m = modelOf(d, w);
      const title = "What copies get";
      if (!m)
        return {
          id: "rolls",
          title,
          fields: [
            {
              ...{ id: "rolls-none", label: "Stats", kind: "fact" },
              value: "None: all copies are the same",
            },
          ],
        };
      const own = uniqueQuality(d.id),
        b = rollBudget(m, level, qualityOf(d.id));
      return {
        id: "rolls",
        title,
        fields: [
          {
            ...{ id: "rolls-level", label: "Item level", kind: "number" },
            ...{ value: b.itemLevel, step: 1 },
            ...{ min: m.firstLevel, max: ITEM_LEVELS.max },
            onChange: (v: number) => {
              level = Math.round(v);
              ui.invalidate();
            },
          },
          own
            ? {
                ...{ id: "rolls-quality", label: "Quality", kind: "fact" },
                value: `${capital(own)}, always: it is a Unique`,
              }
            : {
                ...{ id: "rolls-quality", label: "Quality", kind: "choice" },
                value: quality,
                options: ITEM_QUALITIES.map((q) => ({
                  value: q,
                  label: capital(q),
                })),
                onChange: (v: string) => {
                  quality = v as ItemQuality;
                  ui.invalidate();
                },
              },
          {
            ...{ id: "rolls-points", label: "Points", kind: "fact" },
            value: `${Math.round(b.spent)}, all spent (level and slot give ${Math.round(b.base)})`,
          },
          {
            ...{ id: "rolls-main", label: "Always", kind: "fact" },
            value: `${figure(m.main, b.main)} ${ITEM_STATS[m.main].label}`,
          },
          {
            ...{ id: "rolls-lines", label: "And", kind: "fact" },
            value: `${b.lines} of these ${m.pool.length}`,
          },
          ...m.pool.map((stat) => ({
            ...{ id: `rolls-${stat}`, kind: "fact" as const },
            label: capital(ITEM_STATS[stat].label),
            value: [
              ...new Set(b.linePoints.map((points) => figure(stat, points))),
            ].join(" to "),
          })),
        ],
      };
    },
    /** A weapon beside the others that fire the same way. */
    strength(id: string, w: WeaponDefinition): PropertyGroup | undefined {
      const s = besideOthers(id, w);
      return (
        s && {
          id: "strength",
          title: "Beside other weapons",
          fields: [
            {
              ...{
                id: "strength-mine",
                label: "Damage in a second",
                kind: "fact",
              },
              value: s.mine.toFixed(0),
              tone: s.warning ? "warning" : undefined,
            },
            {
              id: "strength-others",
              label: `${s.count} other ${nameText(s.mode)} weapons`,
              kind: "fact",
              value: `${s.low.toFixed(0)} to ${s.high.toFixed(0)}`,
            },
            ...(s.warning
              ? [
                  {
                    ...{
                      id: "strength-warning",
                      label: "Look again",
                      kind: "fact" as const,
                    },
                    ...{ value: s.warning, tone: "warning" as const },
                  },
                ]
              : []),
          ],
        }
      );
    },
  };
}
export type ItemForge = ReturnType<typeof createItemForge>;

/** Where the picture stands in the game, and how large: in a bag, turned, in a slot, on a shelf. */
export function iconPlaces(d: InventoryDefinition, r: Rect) {
  const cell = 38,
    bag = { w: d.width * cell - 4, h: d.height * cell - 4 },
    sizes = [
      { label: "In a bag", ...bag },
      ...(d.width === d.height
        ? []
        : [{ label: "Turned", w: bag.h, h: bag.w }]),
      { label: "In a slot", w: 54, h: 54 },
      { label: "Small", w: 26, h: 26 },
    ],
    gap = 22,
    whole = sizes.reduce((sum, s) => sum + s.w, 0) + gap * (sizes.length - 1),
    high = Math.max(...sizes.map((s) => s.h)),
    scale = Math.min(1, (r.w - 24) / whole, (r.h - 44) / high);
  let x = r.x + (r.w - whole * scale) / 2;
  return sizes.map((s) => {
    const box = {
      ...{ x, w: s.w * scale, h: s.h * scale },
      y: r.y + 12 + ((high - s.h) * scale) / 2,
    };
    x += (s.w + gap) * scale;
    return { label: s.label, box, below: r.y + 20 + high * scale };
  });
}
