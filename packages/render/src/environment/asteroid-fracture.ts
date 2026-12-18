export type AsteroidFracture = "intact" | "split" | "shatter";
export interface Fragment {
  cells: number[];
  mass: number;
  x: number;
  y: number;
  inertia: number;
  vx: number;
  vy: number;
  spin: number;
}

/** Four-connected columns only. Even diagonal contacts must separate.
 * A fracture line parts the cells without deleting any of their volume.
 */
export function connectedRock(
  high: Int16Array,
  low: Int16Array,
  sectors?: Uint8Array,
) {
  const n = Math.sqrt(high.length);
  const unit = 2 / n;
  const ids = new Uint16Array(high.length);
  const pieces: Fragment[] = [];
  for (let k = 0; k < high.length; k++) {
    if (!high[k] || ids[k]) continue;
    const cells = [k];
    const id = pieces.length + 1;
    ids[k] = id;
    let x = 0,
      y = 0,
      mass = 0,
      inertia = 0;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i],
        m = high[cell] - low[cell];
      const a = ((cell % n) + 0.5) * unit - 1,
        b = (Math.floor(cell / n) + 0.5) * unit - 1;
      mass += m;
      x += a * m;
      y += b * m;
      inertia += (a * a + b * b + (unit * unit) / 6) * m;
      for (const j of [cell - 1, cell + 1, cell - n, cell + n]) {
        if (!high[j] || ids[j] || (sectors && sectors[j] !== sectors[cell]))
          continue;
        ids[j] = id;
        cells.push(j);
      }
    }
    x /= mass;
    y /= mass;
    inertia -= mass * (x * x + y * y);
    pieces.push({ cells, mass, x, y, inertia, vx: 0, vy: 0, spin: 0 });
  }
  pieces.sort((a, b) => b.mass - a.mass);
  return { ids, pieces };
}

export const MAX_VISIBLE_FRAGMENTS = 24;

// A heavily perforated body can leave dozens of single-cell flecks.
// Group only the smallest ones with the largest remaining mass, conserving
// all their volume and exposed faces while bounding the preview draw count.
export function limitFragments(pieces: Fragment[]) {
  if (pieces.length <= MAX_VISIBLE_FRAGMENTS) return;
  const largest = pieces[0];
  for (const p of pieces.splice(MAX_VISIBLE_FRAGMENTS)) {
    const mass = largest.mass + p.mass;
    const dx = p.x - largest.x,
      dy = p.y - largest.y;
    // Parallel-axis theorem about the new combined centre.
    largest.inertia +=
      p.inertia + ((dx * dx + dy * dy) * largest.mass * p.mass) / mass;
    largest.x += (dx * p.mass) / mass;
    largest.y += (dy * p.mass) / mass;
    largest.mass = mass;
    largest.cells.push(...p.cells);
  }
}

// Unit impulse along the break, with a bounded spin from the offset
// between the centre of mass and the application point. Remove residual
// drift and net spin so the parent frame conserves XY and angular momentum.
export function separateRock(pieces: Fragment[]) {
  if (pieces.length < 2) return;
  let mass = 0,
    x = 0,
    y = 0;
  for (const p of pieces) {
    mass += p.mass;
    x += p.x * p.mass;
    y += p.y * p.mass;
  }
  x /= mass;
  y /= mass;
  let vx = 0,
    vy = 0,
    angular = 0,
    inertia = 0;
  for (const p of pieces) {
    const a = p.x - x,
      b = p.y - y,
      r = Math.hypot(a, b);
    const speed = Math.min(0.54, 0.16 * Math.cbrt(mass / p.mass));
    const gain = speed / Math.max(r, 0.03);
    p.vx = a * gain;
    p.vy = b * gain;
    const lever =
      Math.sin(p.cells[0] * 31.2) * Math.sqrt(p.inertia / p.mass) * 0.16;
    p.spin = Math.max(
      -0.66,
      Math.min(0.66, (lever * p.mass * speed) / p.inertia),
    );
    angular += p.spin * p.inertia;
    inertia += p.inertia;
    vx += p.vx * p.mass;
    vy += p.vy * p.mass;
  }
  for (const p of pieces) {
    p.vx -= vx / mass;
    p.vy -= vy / mass;
    p.spin -= angular / inertia;
  }
}
