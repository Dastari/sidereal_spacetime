/**
 * Pure deterministic prefab compartment atmosphere pressure model (#187).
 *
 * Models smooth depressurization when vented or unsealed to vacuum, smooth
 * repressurization when sealed and powered, breathable pressure threshold,
 * and vacuum/hypoxia exposure severity.
 */

export const COMPARTMENT_PRESSURE = {
  /** Nominal cabin atmosphere pressure (kPa, sea-level standard). */
  nominalKpa: 101.3,
  /** Minimum breathable pressure threshold (kPa). */
  breathableThresholdKpa: 60,
  /** Below this pressure, atmosphere is effectively vacuum hazard (kPa). */
  vacuumThresholdKpa: 15,
  /** Depressurization rate when vented or exposed to open vacuum (kPa/s). */
  depressurizeRateKpaPerSec: 25,
  /** Repressurization rate when sealed and life support is powered (kPa/s). */
  repressurizeRateKpaPerSec: 15,
  /** Air exchange conductance per metre of open doorway or open edge (m²/s per m). */
  equalizeConductancePerM: 8,
  /** Snap threshold (kPa) so settling rooms converge cleanly to rest with zero writes. */
  equalizeSnapKpa: 0.05,
  /** Holes in the hull (`hull-holes`, each 1/4 m) that empty a room as fast as an open hatch. Life
   * support keeps up with two of them. */
  fullLeakHullCells: 4,
} as const;

export type VacuumExposureSeverity = "none" | "hypoxia" | "vacuum";

export interface CompartmentRoomState {
  readonly id: string;
  readonly pressureKpa: number;
  /** Floor area (m²) used as relative air capacity; defaults to 1 if omitted/non-positive. */
  readonly volume?: number;
  readonly vented: boolean;
  /** Directly exposed to open vacuum (open unshielded exterior hatch or >= 1 m hull breach). */
  readonly breached: boolean;
  /** Proportional hull leak fraction in [0, 1] (`min(1, holes / 4)`). */
  readonly hullLeakFraction?: number;
}

export interface CompartmentAirLink {
  readonly a: string;
  readonly b: string;
  /** Clear opening width in metres (door span or open edge length). */
  readonly widthM: number;
}

const MAX_SUBSTEP_SECONDS = 0.05;
const MAX_LINK_EXCHANGE_FRACTION = 0.45;
/** Equilibrium freeze threshold (kPa/s) so balanced powered leaks settle to zero writes. */
const EQUILIBRIUM_RATE_KPA_PER_SEC = 0.02;

const zero = (n: number) => (Object.is(n, -0) ? 0 : n);

function clampLeakFraction(fraction: number | undefined): number {
  if (fraction === undefined || !Number.isFinite(fraction) || fraction <= 0)
    return 0;
  return fraction >= 1 ? 1 : fraction;
}

function clampPressure(kPa: number): number {
  if (!Number.isFinite(kPa)) return 0;
  return zero(Math.max(0, Math.min(COMPARTMENT_PRESSURE.nominalKpa, kPa)));
}

function round6(n: number): number {
  return clampPressure(Math.round(n * 1e6) / 1e6);
}

/**
 * Connected rooms reachable through `links` from any room in `directlyUnsealed`.
 */
export function connectedUnsealedRooms(
  roomIds: Iterable<string>,
  links: readonly CompartmentAirLink[],
  directlyUnsealed: ReadonlySet<string>,
): Set<string> {
  const unsealed = new Set<string>();
  if (directlyUnsealed.size === 0) return unsealed;
  const known = new Set(roomIds);
  const adj = new Map<string, string[]>();
  for (const link of links) {
    if (
      link.a === link.b ||
      !known.has(link.a) ||
      !known.has(link.b) ||
      !(link.widthM > 0)
    )
      continue;
    let listA = adj.get(link.a);
    if (!listA) adj.set(link.a, (listA = []));
    listA.push(link.b);
    let listB = adj.get(link.b);
    if (!listB) adj.set(link.b, (listB = []));
    listB.push(link.a);
  }
  const queue: string[] = [];
  for (const id of directlyUnsealed) {
    if (!known.has(id) || unsealed.has(id)) continue;
    unsealed.add(id);
    queue.push(id);
  }
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const next of adj.get(id) ?? []) {
      if (unsealed.has(next)) continue;
      unsealed.add(next);
      queue.push(next);
    }
  }
  return unsealed;
}

/**
 * Step a multi-room ship atmosphere network over `dtSeconds` (#892):
 * - Rooms joined by open doors or open edges exchange air smoothly, conserving
 *   volume-weighted pressure across sealed connected components.
 * - Directly vented or breached rooms lose air to space; any connected room
 *   loses air through them and does not repressurize until separated by closed
 *   doors or repaired/sealed.
 * - Sealed components repressurize at `repressurizeRateKpaPerSec` when powered
 *   (matching single-room life support), or hold/equalize when unpowered.
 * - Rooms already at rest return their exact input pressures without jitter.
 */
export function stepCompartmentNetwork(
  rooms: readonly CompartmentRoomState[],
  links: readonly CompartmentAirLink[],
  dtSeconds: number,
  powered = true,
  recovery = 1,
): Map<string, number> {
  const out = new Map<string, number>();
  if (rooms.length === 0) return out;
  const indexById = new Map<string, number>();
  const p = new Float64Array(rooms.length);
  const startP = new Float64Array(rooms.length);
  const vol = new Float64Array(rooms.length);
  const leak = new Float64Array(rooms.length);
  const hardOpen = new Uint8Array(rooms.length);
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i]!;
    indexById.set(r.id, i);
    const clamped = clampPressure(r.pressureKpa);
    p[i] = clamped;
    startP[i] = clamped;
    vol[i] =
      r.volume !== undefined && Number.isFinite(r.volume) && r.volume > 0
        ? r.volume
        : 1;
    const lf = clampLeakFraction(r.hullLeakFraction);
    leak[i] = lf;
    hardOpen[i] = r.vented || r.breached || lf >= 1 ? 1 : 0;
    out.set(r.id, clamped);
  }
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return out;

  // Build deduplicated undirected edges with summed widths.
  const edgeWidth = new Map<string, { i: number; j: number; widthM: number }>();
  const adj: number[][] = Array.from({ length: rooms.length }, () => []);
  for (const link of links) {
    if (!(link.widthM > 0) || !Number.isFinite(link.widthM)) continue;
    const a = indexById.get(link.a);
    const b = indexById.get(link.b);
    if (a === undefined || b === undefined || a === b) continue;
    const i = Math.min(a, b);
    const j = Math.max(a, b);
    const key = `${i}:${j}`;
    const existing = edgeWidth.get(key);
    if (existing) existing.widthM += link.widthM;
    else {
      edgeWidth.set(key, { i, j, widthM: link.widthM });
      adj[i]!.push(j);
      adj[j]!.push(i);
    }
  }
  const activeEdges = [...edgeWidth.values()];

  // Partition into connected components.
  const compOf = new Int32Array(rooms.length).fill(-1);
  const components: {
    indices: number[];
    hardUnsealed: boolean;
    hasPartialLeak: boolean;
  }[] = [];
  for (let start = 0; start < rooms.length; start++) {
    if (compOf[start]! >= 0) continue;
    const cid = components.length;
    const indices: number[] = [];
    let hardUnsealed = false;
    let hasPartialLeak = false;
    const queue = [start];
    compOf[start] = cid;
    while (queue.length > 0) {
      const idx = queue.shift()!;
      indices.push(idx);
      if (hardOpen[idx]) hardUnsealed = true;
      else if (leak[idx]! > 0) hasPartialLeak = true;
      for (const next of adj[idx]!) {
        if (compOf[next]! >= 0) continue;
        compOf[next] = cid;
        queue.push(next);
      }
    }
    components.push({ indices, hardUnsealed, hasPartialLeak });
  }

  // Fast check per component: skip components completely at rest.
  const activeComp = new Uint8Array(components.length);
  let anyActive = false;
  for (let c = 0; c < components.length; c++) {
    const comp = components[c]!;
    let minP = Infinity;
    let maxP = -Infinity;
    let wantsRise = false;
    let wantsFall = false;
    for (const idx of comp.indices) {
      const cur = p[idx]!;
      if (cur < minP) minP = cur;
      if (cur > maxP) maxP = cur;
      if (!comp.hardUnsealed) {
        const net =
          (powered
            ? COMPARTMENT_PRESSURE.repressurizeRateKpaPerSec * recovery
            : 0) -
          COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec * leak[idx]!;
        if (net > 0 && cur < COMPARTMENT_PRESSURE.nominalKpa) wantsRise = true;
        if (net < 0 && cur > 0) wantsFall = true;
      }
    }
    const needsStep = comp.hardUnsealed
      ? maxP > 0
      : maxP - minP > 0 || wantsRise || wantsFall;
    if (needsStep) {
      activeComp[c] = 1;
      anyActive = true;
    }
  }
  if (!anyActive) return out;

  // Isolated single rooms match `stepCompartmentPressure` / direct rate without sub-step drift.
  for (let c = 0; c < components.length; c++) {
    if (!activeComp[c]) continue;
    const comp = components[c]!;
    if (comp.indices.length === 1) {
      const idx = comp.indices[0]!;
      const room = rooms[idx]!;
      if (hardOpen[idx]) {
        p[idx] = stepCompartmentPressure(
          p[idx]!,
          room.vented,
          false,
          dtSeconds,
          powered,
          recovery,
        );
      } else if (leak[idx]! > 0) {
        const net =
          (powered
            ? COMPARTMENT_PRESSURE.repressurizeRateKpaPerSec * recovery
            : 0) -
          COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec * leak[idx]!;
        p[idx] = clampPressure(p[idx]! + net * dtSeconds);
      } else {
        p[idx] = stepCompartmentPressure(
          p[idx]!,
          false,
          true,
          dtSeconds,
          powered,
          recovery,
        );
      }
      activeComp[c] = 0;
    }
  }

  // Multi-room active components use deterministic bounded sub-steps.
  const hasMultiRoomActive = activeComp.some((v) => v === 1);
  if (hasMultiRoomActive) {
    const steps = Math.max(1, Math.ceil(dtSeconds / MAX_SUBSTEP_SECONDS));
    const subDt = dtSeconds / steps;
    const delta = new Float64Array(rooms.length);
    const lastRate = new Float64Array(rooms.length);
    for (let step = 0; step < steps; step++) {
      delta.fill(0);
      for (const edge of activeEdges) {
        if (!activeComp[compOf[edge.i]!]) continue;
        const pi = p[edge.i]!;
        const pj = p[edge.j]!;
        const diff = pj - pi;
        if (diff === 0) continue;
        const vi = vol[edge.i]!;
        const vj = vol[edge.j]!;
        const maxExchange =
          MAX_LINK_EXCHANGE_FRACTION * ((vi * vj) / (vi + vj));
        const conductanceDt = Math.min(
          COMPARTMENT_PRESSURE.equalizeConductancePerM * edge.widthM * subDt,
          maxExchange,
        );
        const massFlow = conductanceDt * diff;
        delta[edge.i]! += massFlow / vi;
        delta[edge.j]! -= massFlow / vj;
      }
      for (let i = 0; i < rooms.length; i++) {
        const cid = compOf[i]!;
        if (!activeComp[cid]) continue;
        const prev = p[i]!;
        let next = prev + delta[i]!;
        if (hardOpen[i]) {
          next -= COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec * subDt;
        } else {
          if (leak[i]! > 0) {
            next -=
              COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec * leak[i]! * subDt;
          }
          if (!components[cid]!.hardUnsealed && powered) {
            next +=
              COMPARTMENT_PRESSURE.repressurizeRateKpaPerSec * recovery * subDt;
          }
        }
        const clamped = clampPressure(next);
        if (step === steps - 1) lastRate[i] = Math.abs(clamped - prev) / subDt;
        p[i] = clamped;
      }
    }

    // Converge near-equilibrium components cleanly so resting rooms write nothing.
    for (let c = 0; c < components.length; c++) {
      if (!activeComp[c]) continue;
      const comp = components[c]!;
      if (comp.hardUnsealed) {
        for (const idx of comp.indices) {
          if (p[idx]! < COMPARTMENT_PRESSURE.equalizeSnapKpa) p[idx] = 0;
        }
      } else if (!powered && !comp.hasPartialLeak) {
        let minP = Infinity;
        let maxP = -Infinity;
        let sumPV = 0;
        let sumV = 0;
        for (const idx of comp.indices) {
          const cur = p[idx]!;
          const v = vol[idx]!;
          if (cur < minP) minP = cur;
          if (cur > maxP) maxP = cur;
          sumPV += cur * v;
          sumV += v;
        }
        if (maxP - minP <= COMPARTMENT_PRESSURE.equalizeSnapKpa && sumV > 0) {
          const mean = round6(sumPV / sumV);
          for (const idx of comp.indices) p[idx] = mean;
        }
      } else if (comp.hasPartialLeak) {
        let maxRate = 0;
        let maxTotalDelta = 0;
        for (const idx of comp.indices) {
          if (lastRate[idx]! > maxRate) maxRate = lastRate[idx]!;
          const td = Math.abs(p[idx]! - startP[idx]!);
          if (td > maxTotalDelta) maxTotalDelta = td;
        }
        if (
          maxRate < EQUILIBRIUM_RATE_KPA_PER_SEC &&
          maxTotalDelta < COMPARTMENT_PRESSURE.equalizeSnapKpa
        ) {
          for (const idx of comp.indices) p[idx] = startP[idx]!;
        } else {
          for (const idx of comp.indices) {
            if (p[idx]! < 1e-4) p[idx] = 0;
            else if (COMPARTMENT_PRESSURE.nominalKpa - p[idx]! < 1e-4)
              p[idx] = COMPARTMENT_PRESSURE.nominalKpa;
          }
        }
      }
    }
  }

  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i]!;
    const rounded = round6(p[i]!);
    const original = clampPressure(r.pressureKpa);
    out.set(r.id, rounded === original ? original : rounded);
  }
  return out;
}

/**
 * Step a compartment's pressure over `dtSeconds`:
 * - When `vented` is true OR `sealed` is false (open to vacuum), depressurizes smoothly to 0 kPa.
 * - When sealed (`!vented && sealed`) and `powered`, repressurizes smoothly to nominal 101.3 kPa.
 * - When sealed (`!vented && sealed`) and unpowered, holds its current pressure.
 */
export function stepCompartmentPressure(
  kPa: number,
  vented: boolean,
  sealed: boolean,
  dtSeconds: number,
  powered = true,
  recovery = 1,
): number {
  const current = clampPressure(kPa);
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return current;
  if (vented || !sealed) {
    const next =
      current - COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec * dtSeconds;
    return clampPressure(Math.round(next * 1e6) / 1e6);
  }
  if (!powered) return current;
  const next =
    current +
    COMPARTMENT_PRESSURE.repressurizeRateKpaPerSec * recovery * dtSeconds;
  return clampPressure(Math.round(next * 1e6) / 1e6);
}

/** True when cabin atmosphere is breathable without a sealed helmet (>= 60 kPa). */
export function isBreathablePressure(kPa: number): boolean {
  return (
    Number.isFinite(kPa) && kPa >= COMPARTMENT_PRESSURE.breathableThresholdKpa
  );
}

/** Environmental exposure severity for an unsealed character at `kPa`. */
export function vacuumExposureSeverity(kPa: number): VacuumExposureSeverity {
  if (!Number.isFinite(kPa) || kPa < COMPARTMENT_PRESSURE.vacuumThresholdKpa)
    return "vacuum";
  if (kPa < COMPARTMENT_PRESSURE.breathableThresholdKpa) return "hypoxia";
  return "none";
}
