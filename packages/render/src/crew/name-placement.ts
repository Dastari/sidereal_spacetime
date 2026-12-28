/** Reused screen bounds in CSS pixels for one named body. */
export class NamePlacement {
  x = 0;
  y = 0;
  paintedFraction = 1;
  halfWidth = 0;
  halfHeight = 0;
  head = 0;
  foot = 0;
  radius = 0;
  distance = 0;
  hovered = false;
  chosen = false;
  opacity = 0;
  lower = false;
  chest = 0;
  chestHeight = 0;
  aboveHeight = 0;
  aboveX = 0;
  constructor(readonly id: string) {}

  get centreX() {
    return this.lower ? this.x : this.aboveX;
  }

  get centre() {
    return this.lower ? this.chest : this.y;
  }
}

function priority(a: NamePlacement, b: NamePlacement) {
  if (a.hovered !== b.hovered) return a.hovered ? -1 : 1;
  const lead =
    a.distance - b.distance + (Number(b.chosen) - Number(a.chosen)) * 0.4;
  return lead || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function fits(names: NamePlacement[], i: number, x: number, y: number) {
  const name = names[i]!;
  const gap = name.chosen ? 2 : 6;
  const half = name.halfWidth + gap;
  for (let j = 0; j < names.length; j++) {
    if (i === j) continue;
    const other = names[j]!;
    // Protect faces even when their own names lost the contest. When
    // pointing into a middle row, reserve the face itself without its padding.
    const clearance = name.hovered ? other.radius * 0.5 : other.radius + gap;
    if (
      Math.abs(x - other.x) < half + other.radius &&
      Math.abs(y - other.head) < name.halfHeight + clearance
    )
      return false;
    if (
      j < i &&
      other.chosen &&
      Math.abs(x - other.centreX) < half + other.halfWidth &&
      Math.abs(y - other.centre) < name.halfHeight + other.halfHeight + gap
    )
      return false;
  }
  return true;
}

/** Reserve space from front to back. Give incumbents a small lead so footsteps
 * cannot continually swap two near-ties. Test the cursor against the body,
 * independent of where its text ended up. */
export function placeNames(
  names: NamePlacement[],
  x: number,
  y: number,
  dt: number,
) {
  let hovered: NamePlacement | undefined;
  for (const name of names) {
    const radius = name.radius + (name.hovered ? 3 : 0);
    if (
      Math.abs(x - name.x) <= radius &&
      y >= name.head - radius &&
      y <= name.foot + 2 &&
      (!hovered || priority(name, hovered) < 0)
    )
      hovered = name;
  }
  for (const name of names) name.hovered = name === hovered;
  names.sort(priority);
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    // When the next row blocks the nearest or pointed name, try the wearer's
    // chest. Keep that anchor until it clears the crowd or loses priority.
    const above = fits(names, i, name.aboveX, name.y);
    const lower =
      i === 0 &&
      names.length > 1 &&
      (name.lower || !above) &&
      fits(names, i, name.x, name.chest);
    const clear = lower || above;
    if (!name.opacity) name.lower = lower;
    // Keep the winner while it fades between anchors. Otherwise a neighbour
    // can take its place halfway through the handover.
    name.chosen = clear;
    name.opacity =
      clear && name.lower === lower
        ? Math.min(1, name.opacity + dt * 8)
        : Math.max(0, name.opacity - dt * 12);
  }
}
