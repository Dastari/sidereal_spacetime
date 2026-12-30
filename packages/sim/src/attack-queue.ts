/**
 * Pure ship-computer attack queue rules shared across server authority, client hit-testing,
 * and UI projection. Server reducers remain the sole source of truth for validation, queue
 * ownership, and weapon assignment.
 */

export const MAX_ATTACK_QUEUE_TARGETS = 24;
export const ATTACK_QUEUE_STEP_MICROS = 200_000n;

export interface AttackQueueAppendResult {
  readonly targets: string[];
  readonly added: string[];
  readonly duplicates: number;
  readonly truncated: number;
}

/**
 * Append incoming target IDs to an existing ordered attack queue while preserving order,
 * deduplicating existing and incoming entries, and bounding total length.
 */
export function appendAttackTargets(
  existing: readonly string[],
  incoming: readonly string[],
  max = MAX_ATTACK_QUEUE_TARGETS,
): AttackQueueAppendResult {
  const limit = Math.max(0, Math.floor(max));
  const seen = new Set<string>();
  const targets: string[] = [];
  for (const raw of existing) {
    const id = raw.trim();
    if (!id || seen.has(id) || targets.length >= limit) continue;
    seen.add(id);
    targets.push(id);
  }
  const added: string[] = [];
  let duplicates = 0;
  let truncated = 0;
  for (const raw of incoming) {
    const id = raw.trim();
    if (!id) continue;
    if (seen.has(id)) {
      duplicates++;
      continue;
    }
    if (targets.length >= limit) {
      truncated++;
      continue;
    }
    seen.add(id);
    targets.push(id);
    added.push(id);
  }
  return { targets, added, duplicates, truncated };
}

/** Remove the current head target from the queue, advancing to the next queued contact. */
export function skipCurrentAttackTarget(existing: readonly string[]): {
  readonly skipped: string | undefined;
  readonly targets: string[];
} {
  if (!existing.length) return { skipped: undefined, targets: [] };
  return { skipped: existing[0], targets: existing.slice(1) };
}

/** Remove a specific target ID from the queue if present. */
export function removeAttackTarget(
  existing: readonly string[],
  targetId: string,
): string[] {
  return existing.filter((id) => id !== targetId);
}

/**
 * Revalidate every queued target in order and prune stale, departed, destroyed, or
 * protected entries while keeping the relative order of remaining valid targets.
 */
export function pruneAttackTargets(
  existing: readonly string[],
  invalidReason: (id: string) => string | undefined,
): {
  readonly targets: string[];
  readonly removed: readonly { readonly id: string; readonly reason: string }[];
} {
  const targets: string[] = [];
  const removed: { id: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const raw of existing) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const reason = invalidReason(id);
    if (reason) removed.push({ id, reason });
    else targets.push(id);
  }
  return { targets, removed };
}

export interface ComputerWeaponEligibility {
  readonly eligible: boolean;
  readonly requiresLock: boolean;
  readonly reason?: string;
}

/**
 * Decide whether the onboard ship computer may assign a mounted weapon to engage an
 * attack-queue target.
 *
 * Rules:
 * - Only weapons marked `crew.automation === "computer"` may be assigned by the computer.
 * - Charged hold-and-release weapons (railguns and lasers, or any weapon with `chargeMs > 0`)
 *   remain strictly manual so deliberate trigger-release behaviour is never bypassed.
 * - Computer-capable missile launchers require a live, ready server missile lock on the
 *   exact active target.
 */
export function computerAttackWeaponEligibility(
  component: {
    readonly kind: string;
    readonly crew?: { readonly automation?: string } | null;
    readonly weapon?: { readonly class?: string } | null;
  },
  chargeMs: number,
): ComputerWeaponEligibility {
  if (!component.weapon) {
    return { eligible: false, requiresLock: false, reason: "Not a weapon" };
  }
  if (
    chargeMs > 0 ||
    component.kind === "railgun" ||
    component.kind === "laser-cannon"
  ) {
    return {
      eligible: false,
      requiresLock: false,
      reason: "Manual charged weapon",
    };
  }
  if (component.crew?.automation !== "computer") {
    return {
      eligible: false,
      requiresLock: false,
      reason: "Manual weapon only",
    };
  }
  if (component.weapon.class === "missile") {
    return { eligible: true, requiresLock: true };
  }
  return { eligible: true, requiresLock: false };
}

export interface ComputerMountCandidate {
  readonly mountId: string;
  readonly dpsScore: number;
  readonly turret: boolean;
  readonly requiresLock: boolean;
}

/**
 * Deterministically prioritize eligible computer-assigned weapons for the active target:
 * direct-fire guns before lock-dependent ordnance, higher effective DPS first, turrets
 * ahead of fixed mounts on ties, then stable mount ID order.
 */
export function orderComputerAttackMounts<T extends ComputerMountCandidate>(
  candidates: readonly T[],
): T[] {
  return [...candidates].sort(
    (a, b) =>
      Number(a.requiresLock) - Number(b.requiresLock) ||
      b.dpsScore - a.dpsScore ||
      Number(b.turret) - Number(a.turret) ||
      (a.mountId < b.mountId ? -1 : a.mountId > b.mountId ? 1 : 0),
  );
}

export interface ScreenBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface ProjectedAttackCandidate {
  readonly id: string;
  readonly cx: number;
  readonly cy: number;
  readonly radiusPx: number;
  readonly distanceM: number;
}

/**
 * Hit-test genuinely visible projected contacts against a canvas CSS-pixel selection box.
 * Returns deduplicated target IDs ordered nearest-first (tie-broken by ID).
 */
export function selectContactsInScreenBox(
  box: ScreenBox,
  viewport: { readonly width: number; readonly height: number },
  candidates: readonly ProjectedAttackCandidate[],
  max = MAX_ATTACK_QUEUE_TARGETS,
): string[] {
  if (
    !Number.isFinite(box.x) ||
    !Number.isFinite(box.y) ||
    !Number.isFinite(box.w) ||
    !Number.isFinite(box.h) ||
    !(viewport.width > 0) ||
    !(viewport.height > 0)
  ) {
    return [];
  }
  const minX = Math.max(0, Math.min(box.x, box.x + box.w));
  const maxX = Math.min(viewport.width, Math.max(box.x, box.x + box.w));
  const minY = Math.max(0, Math.min(box.y, box.y + box.h));
  const maxY = Math.min(viewport.height, Math.max(box.y, box.y + box.h));
  if (maxX < minX || maxY < minY) return [];

  const matched: { id: string; distanceM: number }[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (
      !c.id ||
      seen.has(c.id) ||
      !Number.isFinite(c.cx) ||
      !Number.isFinite(c.cy) ||
      !Number.isFinite(c.distanceM)
    ) {
      continue;
    }
    if (
      c.cx < 0 ||
      c.cx > viewport.width ||
      c.cy < 0 ||
      c.cy > viewport.height
    ) {
      continue;
    }
    const r = Math.max(
      8,
      Math.min(120, Number.isFinite(c.radiusPx) ? c.radiusPx : 8),
    );
    if (
      c.cx + r >= minX &&
      c.cx - r <= maxX &&
      c.cy + r >= minY &&
      c.cy - r <= maxY
    ) {
      seen.add(c.id);
      matched.push({ id: c.id, distanceM: c.distanceM });
    }
  }
  matched.sort(
    (a, b) =>
      a.distanceM - b.distanceM || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return matched.slice(0, Math.max(0, Math.floor(max))).map((m) => m.id);
}
