import { lockRules as rules } from "@sidereal/content/station-panels";
import { areaRight, savedCode, validPass } from "./station-lock-rights";
import { stationPlace } from "./station-visit";
import type { Lock } from "./station-locks";
import {
  canAlarm,
  cardKit,
  engineering,
  lockItems,
  terminalOptions,
  lockSteps,
  proficiency,
  pulseWindow,
  ratedTool,
  workDuration,
} from "./station-lock-work";

const seconds = (ms: number) => Number((ms / 1000).toFixed(3)) + " s";
const life = (s: number) => (s % 60 ? s + " s" : s / 60 + " min");

/** Only facts the actor needs for this offer. Only learned hints are visible. Never send card records,
 * observers, work seeds or deadlines. The reducer still rechecks every command. */
export function lockAdvice(
  ctx: Parameters<typeof lockItems>[0],
  actor: Parameters<typeof lockItems>[1],
  lock: Lock,
  actions: string[],
  staff: boolean,
) {
  if (!actions.length || actions.includes("Stop")) return [];
  const { grade, kind, target } = lock;
  const items = lockItems(ctx, actor);
  const terminal =
    kind === "computer" ? terminalOptions(ctx, actor, lock, items) : undefined;
  const held = items.find((i) => i.equipmentSlot === "hand");
  const uses = (id: string) =>
    Math.max(0, rules.uses - (ctx.db.lockWear?.itemId.find(id)?.uses ?? 0));
  const module = items.some(
    (i) => i.definitionId === "lock-module" && !i.equipmentSlot,
  );
  const { hand, old, blank, copier } = cardKit(ctx, items);
  const place = lock.property ? undefined : stationPlace(ctx, actor);
  const here = place?.room && place.station.rooms.get(place.room);
  // Trespass is checked on the actor's side of a door. A release alone grants no room rights.
  const allowed =
    staff ||
    !!(place && here && areaRight(ctx, place.stationId, here, actor.id));
  const house = place?.station.plan.id === "nelcynda";
  const pass = !lock.property && validPass(ctx, actor.id, target);
  const known = actions.includes("Use code")
    ? savedCode(ctx, actor.id, actor.shipId, lock)
    : undefined;
  const vault = kind === "vault";
  const pairedCard = vault && pass === "card";
  const rank = engineering(ctx, actor.id);
  const training = proficiency(rank);
  const steps = lockSteps(grade);
  const risk = house
    ? "House guards may warn you if seen."
    : !allowed
      ? "Illegal here · Guards may intervene if seen."
      : training < 1
        ? "Permitted · Noise may draw guards."
        : "Permitted · Silent bypass.";
  const sessionRisk =
    !allowed && (pass === "bypass" || pass === "paired")
      ? house
        ? "You may be challenged if seen."
        : "Illegal use · Guards may intervene if seen."
      : "";
  const broken =
    !lock.property && kind === "door" && !!ctx.db.brokenLock?.id.find(target);
  return actions.map((action) => {
    const row = (
      enabled: boolean,
      detail: string,
      warning = "",
      requirement = "",
    ) => ({ action, enabled, detail, warning, requirement });
    switch (action) {
      case "Hack Terminal":
        return row(!!terminal?.trained && !pass && !known, "Hacking 4", risk);
      case "Bypass Security":
        return row(!!terminal?.tool && !pass && !known, "-1 Bypass Tool", risk);
      case "Sign in":
      case "Open storage": {
        if (vault && pass !== "paired")
          return row(
            false,
            pairedCard ? "Finish the bypass" : "Use a card, then bypass",
          );
        return row(
          !!(allowed || pass || terminal?.card),
          staff && !vault
            ? "Staff access"
            : allowed && !vault
              ? "Room access"
              : pass || terminal?.card
                ? "Access granted"
                : "Unlock first",
          sessionRisk,
        );
      }
      case "Remove card":
        return row(true, "Return key card");
      case "Use card":
        return row(
          old?.target === target,
          old?.target === target
            ? "Matching key card held"
            : hand
              ? "Held card won’t open this lock"
              : "Insert a matching key card",
        );
      case "Use code": {
        return row(
          !!known,
          known ?? "",
          kind === "door" &&
            !staff &&
            place &&
            !areaRight(
              ctx,
              place.stationId,
              place.station.rooms.get(lock.room)!,
              actor.id,
            )
            ? "Entry may still be trespassing."
            : "",
        );
      }
      case "Issue card":
      case "Write card":
        return row(
          !!hand && !old,
          hand && !old
            ? action === "Write card"
              ? "Vault card · " + life(rules.copySeconds)
              : "Blank held · " + rules.cardHours + " h"
            : "Hold a blank key card",
        );
      case "Copy card": {
        const missing = [
          !old && "valid key card in hand",
          !blank && "spare blank card",
          !copier
            ? "card copier"
            : !uses(copier.id) && "working copier (worn out)",
        ]
          .filter(Boolean)
          .join(" · ");
        return row(
          !missing,
          missing
            ? "Need " + missing
            : "Cards + copier ready · Up to " + life(rules.copySeconds),
        );
      }
      case "Bypass":
      case "Automatic": {
        if (grade > 4 && !vault)
          return row(false, "No tool rated for this lock");
        const rated =
          !!held && ratedTool(held.definitionId, grade, false, vault);
        const left = rated ? uses(held.id) : 0;
        const tool = rated
          ? (held.definitionId === "precision-bypass"
              ? "Precision bypass tool"
              : "Bypass tool") +
            (left
              ? " held · " + left + (left === 1 ? " use left" : " uses left")
              : " worn out")
          : grade <= 2
            ? "Hold a bypass tool or precision bypass tool"
            : "Hold a precision bypass tool";
        const requirement = [
          vault &&
            (pairedCard
              ? "Card accepted · Must stay valid until done"
              : "Use a vault card first"),
          tool,
          "No skill or perk needed · Engineering " + rank,
          "Training speeds work, widens pulses and cuts noise.",
          "Stay close, tool in hand. Power loss stops work.",
        ]
          .filter(Boolean)
          .join("\n");
        const manual = action === "Bypass";
        return row(
          left > 0 && (!vault || pairedCard),
          manual
            ? steps +
                " pulses · " +
                seconds(pulseWindow(training)) +
                " each. Miss or tap early and you fail." +
                (canAlarm(grade) && !house
                  ? " Alarm possible if heard or monitored."
                  : "")
            : seconds(workDuration(steps, false, training)) + " · No pulses",
          "1 use · " + risk,
          requirement,
        );
      }
      case "Cut": {
        const ready =
          !!held && ratedTool(held.definitionId, grade, true, false);
        const left = ready ? uses(held.id) : 0;
        return row(
          !broken && left > 0,
          broken
            ? "Already broken"
            : (ready
                ? (held.definitionId === "plasma-cutter"
                    ? "Plasma"
                    : "Utility") +
                  " cutter " +
                  (left ? "held" : "worn out")
                : "Hold a utility or plasma cutter") +
                " · " +
                seconds(workDuration(steps, true, training)),
          broken
            ? ""
            : (allowed && !house
                ? "Permitted · Loud, may draw guards."
                : risk + " Loud.") +
                " Stay close and hold cutter. Costs 1 use and breaks the lock. Engineering " +
                rank +
                " · Training speeds cutting. No perk required.",
        );
      }
      case "Repair":
      case "Fit lock":
        if (action === "Repair" && !broken)
          return row(false, "No repairs needed");
        return row(
          module,
          (module ? "Use" : "Carry") +
            " 1 lock module" +
            (action === "Fit lock" ? " · Grade " + (grade + 1) : ""),
        );
      case "Cameras off":
        return row(
          true,
          life(rules.controlSeconds),
          house ? "" : "Guards may investigate.",
        );
      case "Open doors":
      case "Lock doors":
      case "Lights off":
        return row(true, "Local · " + life(rules.controlSeconds));
      case "Messages":
        return row(true, "Read shift notes");
      case "Sign out":
        return row(true, "End session");
      case "Lock":
      case "Unlock":
        return row(true, "Staff control");
      case "Mark private":
      case "Make public":
        return row(true, "Room privacy");
      default:
        return row(true, "Owner access settings");
    }
  });
}
