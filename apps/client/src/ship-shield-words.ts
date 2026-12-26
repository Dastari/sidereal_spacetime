/** The shields of a ship in the few words that Ship systems and the ship builder have for them. */
import { ambienceLook } from "@sidereal/content/ambience";
import {
  shieldEndurance,
  type ShieldStrength,
} from "@sidereal/sim/shield-endurance";
import type { PlannedShield } from "@sidereal/sim/ship-outer-area";

/** The plasma storm as the server knows it, so that these words never say something else. */
const { kind, perM2S, edge } =
  ambienceLook("plasma-storm")!.ambience.hazards!.harm!;
const STORM = { edge: perM2S * edge, heart: perM2S };
const NONE: ShieldStrength = { chargePerM2: 0, rechargePerM2S: 0 };
export const shieldPerM2 = ({ chargePerM2 }: ShieldStrength) =>
  chargePerM2 ? `${chargePerM2.toFixed(1)} per m²` : "None";

/** How long it stands at one place in a plasma storm: "Stands", "30 s". */
export function stormTime(shield: ShieldStrength, place: "edge" | "heart") {
  const { holds, failsInS } = shieldEndurance(shield, {
    ...{ kind, perM2S: STORM[place] },
  });
  return holds
    ? "Stands"
    : !failsInS
      ? "Not at all"
      : failsInS < 100
        ? `${Math.round(failsInS)} s`
        : `${Math.round(failsInS / 60)} min`;
}
/** Both places in one line: "Edge: stands, heart: 30 s". */
export const stormWords = (shield: ShieldStrength = NONE) =>
  shield.chargePerM2
    ? `Edge: ${stormTime(shield, "edge").toLowerCase()}, heart: ${stormTime(shield, "heart").toLowerCase()}`
    : "Nothing holds it off";
const SIZES: Readonly<Record<string, string>> = { SM: "S", MD: "M", LG: "L" };
export const oneMore = ({ sizeClass }: PlannedShield["more"]) =>
  `One more generator ${SIZES[sizeClass]}`;

/** For Ship systems: what the server worked out for the ship as it is now, with its damage and power. */
export function shieldLines(
  now: ShieldStrength | undefined,
  plan: PlannedShield | undefined,
): { label: string; value: string }[] {
  if (!now) return [];
  const lines = [
    { label: "Shield", value: shieldPerM2(now) },
    { label: "Plasma storm", value: stormWords(now) },
  ];
  if (plan) {
    const more: ShieldStrength = {
      chargePerM2:
        now.chargePerM2 + plan.more.chargePerM2 - plan.now.chargePerM2,
      rechargePerM2S:
        now.rechargePerM2S + plan.more.rechargePerM2S - plan.now.rechargePerM2S,
    };
    lines.push({
      label: oneMore(plan.more),
      value: `${shieldPerM2(more)}${plan.more.needsEmitter ? ", with an emitter" : ""}. ${stormWords(more)}`,
    });
  }
  return lines;
}
