import type { SceneState } from "@sidereal/render";
import type { SoundCue } from "@sidereal/render/game-sound";
import type { PageScreenPlace } from "@sidereal/sim/page-screens";
import { technologyOf } from "@sidereal/content/technology";
import { partMaterials } from "@sidereal/content/ship-materials";
import type { ScreenSound } from "./page-screens";

type Hands = Pick<SceneState, "work" | "dead" | "kneeling">;
/** Use the same visible action key as the arm movement. A body entering
 * sight already at work or on the floor has no audible start. */
export function handCue(now: Hands, old: Hands): SoundCue | undefined {
  if (now.dead) return old.dead ? undefined : "body-fall";
  if (old.dead) return;
  if (now.kneeling && !old.kneeling) return "sleeve";
  if (!now.work || now.work.key === old.work?.key) return;
  switch (now.work.kind) {
    case "pick":
      return "lock-pins";
    case "cut":
      return "probe-data";
    case "mend":
      return "harness";
    case "search":
      return "sleeve";
    case "type":
      return "terminal-type";
    case "touch":
      return "sleeve";
  }
}

export function glassCue(
  sound: ScreenSound,
  theme: PageScreenPlace["theme"],
  text: boolean,
): SoundCue {
  if (sound === "screen-leave") return "screen-page";
  if (sound === "screen-key") return text ? "terminal-type" : "panel-key";
  if (sound === "screen-line") return text ? "text-line" : "screen-page";
  if (theme === "riftjack") return "port-terminal";
  if (text) return "text-start";
  return theme === "industrial" || theme === "market"
    ? "terminal-seek"
    : "screen-wake";
}
export const glassRate = (theme: PageScreenPlace["theme"]) => {
  switch (theme) {
    case "industrial":
      return 0.78;
    case "aegis":
      return 0.82;
    case "corsair":
      return 0.88;
    case "covert":
      return 0.94;
    case "umbra":
      return 0.96;
    case "amber":
      return 1.03;
    case "helix":
      return 1.06;
    case "verdant":
      return 1.11;
    case "aurelian":
      return 1.16;
    case "crystalline":
      return 1.21;
    case "riftjack":
      return 0.86;
    case "security":
      return 0.91;
    case "federation":
      return 1.08;
    case "medical":
      return 1.14;
    case "market":
      return 1.18;
    default:
      return 1;
  }
};

type Slot = { mountId: string; componentDefinitionId: string };
/** Only the live fit on the occupied ship. The charge gauge is common to
 * all emitters, so use one tone for the highest active technology. */
export function plantRates(s: SceneState, slots?: readonly Slot[]) {
  let reactor = 1,
    shield = 0;
  const systems = s.shipSystems;
  if (
    systems &&
    s.mountShipId === systems.shipId &&
    !s.eva &&
    !s.stationWays &&
    !s.dead &&
    slots
  ) {
    for (const { mountId, componentDefinitionId: id } of slots) {
      const object = "mount:" + mountId;
      if (systems.resting?.has(object)) continue;
      if (id.startsWith("reactor.") && systems.reactors?.get(object))
        reactor = Math.max(reactor, technologyOf(id));
      if (
        id.startsWith("shield-generator.") &&
        systems.shields?.some((row) => row.powered)
      )
        shield = Math.max(shield, technologyOf(id));
    }
  }
  return {
    reactorRate: 1 - (reactor - 1) * 0.065,
    shieldRate: shield ? 1 + (shield - 1) * 0.075 : undefined,
  };
}

/** A structural mark doesn't carry a material. For a disclosed mount use
 * the composition from its bill, keeping the existing hit for unknowns. */
export function impactCue(
  objectId: string | undefined,
  slots?: readonly Slot[],
  destroyed = false,
): SoundCue {
  if (!objectId?.startsWith("mount:")) return "hull-hit";
  const id = slots?.find(
    (slot) => slot.mountId === objectId.slice(6),
  )?.componentDefinitionId;
  if (!id) return "hull-hit";
  if (id.startsWith("armor-plate.")) return "impact-armour";
  try {
    const bill = partMaterials(id, 100);
    if (destroyed && bill.glass) return "impact-composite";
    if (bill["metal-frame"] || bill["iron-ingot"] || bill["nickel-ingot"])
      return "impact-frame";
  } catch {
    // An older pinned catalogue may have no bill today.
  }
  return "hull-hit";
}

/** Start only when an installed reactor has actually switched on. A missing
 * reading on first subscription, refit or deck change is not a cold start. */
export function startCue(
  s: SceneState,
  prev: SceneState,
  slots?: readonly Slot[],
): SoundCue | undefined {
  if (
    !slots ||
    !s.mountShipId ||
    s.mountShipId !== s.shipSystems?.shipId ||
    s.mountShipId !== prev.shipSystems?.shipId ||
    s.eva ||
    prev.eva ||
    s.dead ||
    prev.dead ||
    s.stationWays ||
    prev.stationWays
  )
    return;
  let highest: ReturnType<typeof technologyOf> | undefined;
  for (const { mountId, componentDefinitionId: id } of slots) {
    const key = "mount:" + mountId;
    if (
      !id.startsWith("reactor.") ||
      s.shipSystems.resting?.has(key) ||
      !s.shipSystems.reactors?.get(key) ||
      prev.shipSystems.reactors?.get(key) !== false
    )
      continue;
    const level = technologyOf(id);
    if (!highest || level > highest) highest = level;
  }
  if (highest) return `start-t${highest}`;
}

/** The last charging sector determines when the common gauge can fill.
 * A stalled or switched-off bank cannot promise a completion. */
export function chargeLeft(s: SceneState) {
  const rows = s.shipSystems?.shields;
  if (
    !rows?.length ||
    !s.mountShipId ||
    s.mountShipId !== s.shipSystems?.shipId ||
    s.eva ||
    s.dead ||
    s.stationWays
  )
    return;
  let time = 0;
  for (const bank of rows) {
    if (!bank.powered || bank.capacityHp <= 0) return;
    if (bank.chargeHp >= bank.capacityHp) continue;
    if (!(bank.rechargePerS > 0)) return;
    time = Math.max(
      time,
      (bank.capacityHp - bank.chargeHp) / bank.rechargePerS,
    );
  }
  return time;
}
