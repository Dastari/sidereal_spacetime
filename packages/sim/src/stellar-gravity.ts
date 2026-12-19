/** Gameplay field of a chart star. The authored scenic radius is in metres and
 * the legacy mass field on fixed bodies is zero. Do not infer SI masses from it. */
export interface StellarWell {
  x: number;
  y: number;
  radius: number;
}
export function stellarPull(
  body: { x: number; y: number },
  stars: readonly StellarWell[],
) {
  let ax = 0,
    ay = 0;
  for (const star of stars) {
    const x = star.x - body.x,
      y = star.y - body.y,
      r = star.radius * 1000,
      d2 = x * x + y * y;
    if (d2 >= r * r || r <= 0) continue;
    // Smooth cutoff and softened core. A 72 m Helion peaks at 0.47 m/s².
    const u2 = d2 / (r * r),
      soft = 0.12;
    const gain = (0.018 * (1 - u2) ** 2) / (r * (u2 + soft * soft) ** 1.5);
    ax += x * gain;
    ay += y * gain;
  }
  return { ax, ay };
}
