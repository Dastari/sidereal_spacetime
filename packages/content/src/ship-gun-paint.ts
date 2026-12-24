/**
 * Paint of the ship guns (#761). The guns are shared with the stations, so their
 * models only name what a surface is: the big plates, the marks, the housing of
 * a point defence gun and the work head of a mining laser. The owner chose the
 * strong colours below on 2026-12-24; a gun must stand out from the hull.
 */
import type { ShipThemeId } from "./ship-prefab";
import { shipStructurePaint } from "./ship-structure-paint";
import type { ShipTheme } from "./ship-themes";

type RGB = readonly [number, number, number];
type Colours = ReturnType<typeof shipStructurePaint>["hull"];
type Theme = Pick<ShipTheme, "id">;

const BLUE: RGB = [0.012, 0.05, 0.34],
  ORANGE: RGB = [1, 0.27, 0.015];

const SURFACE: Readonly<
  Record<string, (id: ShipThemeId, slots: Colours) => RGB>
> = {
  // Riftjack keeps its hazard yellow for machinery.
  gun_plate: (id, slots) => (id === "riftjack" ? slots.trim : slots.primary),
  // The grey accent of Industrial is lost on its yellow hull: its marks are black.
  gun_mark: (id, slots) => (id === "industrial" ? slots.trim : slots.accent),
  // White housings are lost on the pale safety ring of the Common Watch.
  gun_guard: (id, slots) =>
    id === "security" ? BLUE : id === "industrial" ? slots.trim : slots.accent,
  gun_head: (id, slots) => (id === "industrial" ? ORANGE : slots.accent),
};

const known = new Map<ShipThemeId, Colours>();
/** The strong colours of the ship structure (#509), so that guns and hull are one ship. */
function coloursOf(id: ShipThemeId) {
  let colours = known.get(id);
  if (!colours) known.set(id, (colours = shipStructurePaint(id).hull));
  return colours;
}

/** The colour of a gun surface, or undefined for any other surface. */
export function gunPaint(theme: Theme, surface: string): RGB | undefined {
  const paint = SURFACE[surface]?.(theme.id, coloursOf(theme.id));
  if (!paint) return;
  const top = Math.max(...paint),
    // Matt paint swallows light, so weak colours are laid on stronger.
    gain =
      surface === "gun_plate"
        ? top < 0.2
          ? 2
          : 1
        : top > 0.1 && top < 0.5
          ? 1.35
          : 1;
  const [r, g, b] = paint.map((v) => Math.min(1, v * gain));
  return [r!, g!, b!];
}
