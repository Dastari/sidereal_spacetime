/** The shields of a ship in the few words that Ship systems and the ship builder have for them. */
import {
  PLASMA_STORM,
  shieldEndurance,
  type ShieldStrength,
} from "@sidereal/sim/shield-endurance";
import type { PlannedShield } from "@sidereal/sim/ship-outer-area";

const NONE: ShieldStrength = { chargePerM2: 0, rechargePerM2S: 0 };
export const shieldPerM2 = ({ chargePerM2 }: ShieldStrength) =>
  chargePerM2 ? `${chargePerM2.toFixed(1)} per m²` : "None";

/** How long it stands in a plasma storm: "Edge: stands, heart: 30 s". */
export function stormWords(shield: ShieldStrength = NONE) {
  if (!shield.chargePerM2) return "Nothing holds it off";
  const [edge, heart] = [PLASMA_STORM.edge, PLASMA_STORM.heart].map(
    (perM2S) => {
      const { holds, failsInS } = shieldEndurance(shield, {
        kind: PLASMA_STORM.kind,
        perM2S,
      });
      return holds
        ? "stands"
        : failsInS < 100
          ? `${Math.round(failsInS)} s`
          : `${Math.round(failsInS / 60)} min`;
    },
  );
  return `Edge: ${edge}, heart: ${heart}`;
}
const SIZES: Readonly<Record<string, string>> = { SM: "S", MD: "M", LG: "L" };
export const oneMore = ({ more }: PlannedShield) => ({
  label: `One more generator ${SIZES[more.sizeClass]}${more.needsEmitter ? " and an emitter" : ""}`,
  value: `${shieldPerM2(more)}. ${stormWords(more)}`,
});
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
  if (plan)
    lines.push(
      oneMore({
        ...plan,
        more: {
          ...plan.more,
          chargePerM2:
            now.chargePerM2 + plan.more.chargePerM2 - plan.now.chargePerM2,
          rechargePerM2S:
            now.rechargePerM2S +
            plan.more.rechargePerM2S -
            plan.now.rechargePerM2S,
        },
      }),
    );
  return lines;
}
