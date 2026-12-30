/**
 * Hit feedback from authoritative rows only: the damage number of the actor's latest accepted
 * shot (`own_combat_impact`), a red edge flash when the actor's own health drops and the death
 * screen with its respawn countdown (`own_character_vitals`), and the side a hit came from
 * (`own_struck`). Nothing here predicts or decides
 * damage, death or respawn: the server respawns the character automatically.
 */
import {
  compatibleAmmoItemIds,
  weaponSupplySummary,
} from "@sidereal/content/weapon-ammunition";
import { HIT_DIRECTION } from "@sidereal/content/first-shot";
import { stoppedReload } from "@sidereal/sim/abilities";
import { anglesOf } from "@sidereal/sim/first-shot";
import { uiTheme } from "@sidereal/ui/theme";
import type { InventoryState } from "./inventory";
import { drawHitDirection } from "./kit/display/hit-direction";
import { drawPlate } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { buttonWidth, drawButton } from "./kit/display/button";
import { drawText, nameText } from "./kit/display/text";
import { drawImpact } from "./glass-controls";
import { deathChoices, drawRescue, type RescueState } from "./rescue-panel";
import { contextHudRects } from "./action-bar";
import { CanvasUI, palette } from "./toolkit";

export interface CombatHitFeedback {
  shotSequence: bigint;
  damage: number;
  /** "character" | "object" | "hull" | ... */
  kind: string;
  /** Display name of the struck object ("Crewmate" for characters). */
  label: string;
  /** Component damage state, or "dead" for a character this shot killed. */
  targetState: string;
  targetHp: number;
  targetMaxHp: number;
}
export interface VitalsFeedback {
  radiationDose?: number;
  radiationExposed?: boolean;
  health: number;
  maxHealth: number;
  state: string;
  /** While dead: server time (µs since the epoch) of the automatic respawn. */
  downedUntilMicros: bigint;
  hitSequence: bigint;
  lastHitDamage: number;
  /** Where the character wakes up, when known: "aboard <ship>", "on <station>" (presentation only). */
  respawnAt?: string;
  /** The beacon of somebody (Rally Point) where the player may come back instead. */
  beacon?: { id: string; name: string; chosen: boolean };
}

export interface StruckFeedback {
  hitMicros: bigint;
  /** One bit for each side (`sim/first-shot`). */
  sides: number;
  /** The sides are those of space, not of the deck. */
  space: boolean;
}
/** The own body on the screen, and where one metre along each axis of its deck (or of space)
 * leads. Read each frame, so a hit keeps its place when the camera turns. */
export type BodyCompass = (space: boolean) =>
  | {
      x: number;
      y: number;
      alongX: readonly [number, number];
      alongY: readonly [number, number];
    }
  | undefined;
/** The angle on the screen of a direction on the deck, clockwise from +Y. */
export function screenAngle(
  compass: NonNullable<ReturnType<BodyCompass>>,
  angle: number,
) {
  const x = Math.sin(angle),
    y = Math.cos(angle);
  return Math.atan2(
    compass.alongX[1] * x + compass.alongY[1] * y,
    compass.alongX[0] * x + compass.alongY[0] * y,
  );
}

/** Death screen lines for the countdown (exported for tests). */
export function deathText(
  vitals: Pick<VitalsFeedback, "downedUntilMicros" | "respawnAt" | "beacon">,
  wallMicros: number,
) {
  const left = Math.max(
    0,
    Math.ceil((Number(vitals.downedUntilMicros) - wallMicros) / 1e6),
  );
  const where = vitals.beacon?.chosen
    ? ` at the beacon of ${nameText(vitals.beacon.name)}`
    : vitals.respawnAt
      ? ` ${vitals.respawnAt}`
      : "";
  return {
    title: "You died",
    // The time first: a long name must not push it off the line.
    countdown:
      left > 0 ? `You wake up in ${left} s${where}` : `You wake up${where}…`,
    note: "Your inventory is safe. Nothing was dropped.",
  };
}

const NUMBER_MS = 1300;
const FLASH_MS = 450;
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Text of the damage number for a shot (exported for tests). */
export function hitText(hit: CombatHitFeedback): string {
  const amount = Math.round(hit.damage);
  const head = amount > 0 ? `-${amount}` : "No damage";
  const detail =
    hit.targetState === "dead"
      ? `${hit.label} killed`
      : hit.targetMaxHp > 0
        ? `${hit.label} · ${title(hit.targetState)} ${Math.ceil(hit.targetHp)}/${hit.targetMaxHp}`
        : hit.label;
  return `${head}  ${detail}`;
}

/** Where the news of the own death stands. */
export const deathRect = (w: number, h: number) => ({
  x: (w - Math.min(440, w - 32)) / 2,
  y: Math.max(64, h * 0.16),
  w: Math.min(440, w - 32),
  h: 104,
});

export function createCombatFeedback(
  clock: () => number = () => performance.now(),
  wallMicros: () => number = () => Date.now() * 1000,
) {
  let lastShot: bigint | undefined;
  let shotAt = -Infinity;
  let shot: CombatHitFeedback | undefined;
  let lastHitSeq: bigint | undefined;
  let hurtAt = -Infinity;
  let hurt = 0;
  let primed = false;
  let struckMicros = 0n;
  /** By frame and direction: a side that is hit again starts anew. */
  const struck = new Map<
    string,
    { angle: number; space: boolean; at: number }
  >();
  let hurtGradCache:
    | {
        ctx: CanvasRenderingContext2D;
        w: number;
        h: number;
        grad: CanvasGradient;
      }
    | undefined;
  let deathGradCache:
    | {
        ctx: CanvasRenderingContext2D;
        w: number;
        h: number;
        grad: CanvasGradient;
      }
    | undefined;
  return function draw(
    ui: CanvasUI,
    w: number,
    h: number,
    state: {
      connected: boolean;
      reducedMotion?: boolean;
      combat?: { lastHit?: CombatHitFeedback };
      vitals?: VitalsFeedback;
      struck?: StruckFeedback;
      rescue?: RescueState;
      /** Bad air does harm four times a second. The picture closes in then; a red flash for each
       * would flicker. */
      suitWarning?: { danger: boolean; due: bigint };
      /** 0: the player turned the full screen effects off, so the red edges are drawn here. */
      effectAmount?: number;
    },
    redraw: () => void,
    /** Top of the player's own readings; the damage taken shows above it. */
    readings = h - 190,
    /** Top of the panels at the weapon; the damage dealt shows above it. */
    weapon = contextHudRects(w, h, true).weapon.y,
    compass?: BodyCompass,
    callTow?: () => void,
    comeBackAt?: (beaconId: string, yes: boolean) => void,
  ) {
    const now = clock();
    const hit = state.combat?.lastHit;
    const vitals = state.vitals;
    // Rows present when the subscription becomes ready are history, not new hits.
    if (!primed) {
      if (!state.connected) return;
      primed = true;
      lastShot = hit?.shotSequence;
      lastHitSeq = vitals?.hitSequence;
      struckMicros = state.struck?.hitMicros ?? 0n;
    }
    if (hit && hit.shotSequence !== lastShot) {
      if (hit.damage > 0 || hit.kind === "object" || hit.kind === "character") {
        shot = hit;
        shotAt = now;
      }
      lastShot = hit.shotSequence;
    }
    if (vitals && vitals.hitSequence !== lastHitSeq) {
      if (vitals.hitSequence > (lastHitSeq ?? 0n)) {
        hurtAt = now;
        hurt = vitals.lastHitDamage;
      }
      lastHitSeq = vitals.hitSequence;
    }
    // The server forgets a hit soon after; the picture runs on without it.
    if (state.struck && state.struck.hitMicros > struckMicros) {
      struckMicros = state.struck.hitMicros;
      const { sides, space } = state.struck;
      for (const angle of anglesOf(sides))
        struck.set(`${space}:${angle}`, { angle, space, at: now });
    }
    const c = ui.ctx;
    let animating = false;
    for (const [key, { angle, space, at }] of struck) {
      const age = (now - at) / HIT_DIRECTION.shownMs;
      if (age >= 1) {
        struck.delete(key);
        continue;
      }
      animating = true;
      const body = compass?.(space);
      if (body)
        drawHitDirection(
          ui,
          { x: body.x / ui.scale, y: body.y / ui.scale },
          {
            angle: screenAngle(body, angle),
            age,
            reducedMotion: state.reducedMotion,
          },
        );
    }
    // Being hit: red edge flash and the damage taken.
    const hurtK = (now - hurtAt) / FLASH_MS,
      choking =
        !!state.suitWarning?.danger &&
        state.suitWarning.due > 0n &&
        Number(state.suitWarning.due) - wallMicros() < 400_000;
    if (hurtK < 1) animating = true;
    if (hurtK < 1 && !choking) {
      c.save();
      const alpha = (state.reducedMotion ? 0.16 : 0.55) * (1 - hurtK);
      if (
        !hurtGradCache ||
        hurtGradCache.ctx !== c ||
        hurtGradCache.w !== w ||
        hurtGradCache.h !== h
      ) {
        const grad = c.createRadialGradient(
          w / 2,
          h / 2,
          Math.min(w, h) * 0.3,
          w / 2,
          h / 2,
          Math.max(w, h) * 0.75,
        );
        grad.addColorStop(0, "rgba(255,40,70,0)");
        grad.addColorStop(1, "rgba(255,40,70,1)");
        hurtGradCache = { ctx: c, w, h, grad };
      }
      c.globalAlpha *= alpha;
      c.fillStyle = hurtGradCache.grad;
      c.fillRect(0, 0, w, h);
      c.restore();
    }
    // Chat previews stack above these transient rows. The Enter key stays put during a hit.
    let feedbackTop: number | undefined;
    if (
      vitals?.state === "active" &&
      (vitals.radiationExposed || vitals.radiationDose)
    ) {
      const dose = Math.floor(vitals.radiationDose ?? 0);
      feedbackTop = readings - 88;
      const r = { x: 14, y: feedbackTop, w: Math.min(340, w - 28), h: 38 };
      drawPlate(ui, r, { accent: palette.gold });
      drawText(
        ui,
        vitals.radiationExposed
          ? dose >= 100
            ? "Radiation burns · Leave now"
            : `Radiation ${dose}% · Leave before 100%`
          : `Radiation ${dose}% · Recovering`,
        r.x + 12,
        r.y + 9,
        { size: 16, width: r.w - 24, color: palette.gold },
      );
    }
    if (hurtK < 1 && hurt > 0) {
      c.save();
      c.globalAlpha = choking ? 0.85 : 1 - hurtK;
      feedbackTop =
        feedbackTop === undefined ? readings - 72 : feedbackTop - 28;
      drawText(
        ui,
        `-${Math.max(1, Math.round(hurt))} health`,
        28,
        feedbackTop,
        {
          size: 20,
          color: palette.red,
        },
      );
      c.restore();
    }
    // The shooter's damage number rises and fades above the combat panel.
    const shotK = (now - shotAt) / NUMBER_MS;
    if (shot && shotK < 1) {
      animating = true;
      const text = hitText(shot);
      c.save();
      c.globalAlpha = Math.min(1, 2.2 * (1 - shotK));
      const rect = contextHudRects(w, h, true).weapon;
      // On a short screen the player's readings are right beside the weapon.
      const width = h < 500 ? rect.w : Math.min(w - 24, 364);
      const lift = state.reducedMotion ? 0 : shotK * 18;
      drawImpact(
        ui,
        {
          x: Math.max(
            12,
            Math.min(w - width - 12, rect.x + (rect.w - width) / 2),
          ),
          y: Math.max(60, weapon - 53 - lift),
          w: width,
          h: 36,
        },
        text,
        shot.targetState === "dead" || shot.targetState === "destroyed"
          ? "lost"
          : shot.damage > 0
            ? "hit"
            : "absorbed",
      );
      c.restore();
    }
    if (vitals?.state === "dead") {
      // The lids of the blackout close round the body, which stays in sight (`render/screen-effects`).
      // A player without screen effects gets a plain dark edge.
      if (state.effectAmount === 0) {
        c.save();
        if (
          !deathGradCache ||
          deathGradCache.ctx !== c ||
          deathGradCache.w !== w ||
          deathGradCache.h !== h
        ) {
          const shade = c.createRadialGradient(
            w / 2,
            h / 2,
            Math.min(w, h) * 0.15,
            w / 2,
            h / 2,
            Math.max(w, h) * 0.7,
          );
          shade.addColorStop(0, "rgba(20,0,8,0.25)");
          shade.addColorStop(1, "rgba(40,0,12,0.72)");
          deathGradCache = { ctx: c, w, h, grad: shade };
        }
        c.fillStyle = deathGradCache.grad;
        c.fillRect(0, 0, w, h);
        c.restore();
      }
      const text = deathText(vitals, wallMicros());
      const r = deathRect(w, h);
      drawPlate(ui, r, { accent: uiTheme.colors.signalRed });
      drawIcon(ui, { x: r.x + 18, y: r.y + 28, w: 48, h: 48 }, "skull", {
        color: uiTheme.colors.signalRed,
      });
      const x = r.x + 84,
        room = r.w - 100;
      drawText(ui, text.title.toUpperCase(), x, r.y + 15, {
        size: 24,
        color: palette.red,
        tracking: 1,
        width: room,
      });
      drawText(ui, text.countdown, x, r.y + 47, { size: 16, width: room });
      drawText(ui, text.note, x, r.y + 71, {
        size: 14,
        color: palette.muted,
        width: room,
      });
      const { beacon } = vitals,
        key = (choice: "beacon" | "tow") =>
          deathChoices(beacon, state.rescue).find((c) => c.choice === choice)
            ?.action;
      let y = r.y + r.h + 8;
      if (beacon) {
        const label = beacon.chosen
            ? "Come back as usual, with full health"
            : `Come back with half health at the beacon of ${nameText(beacon.name)}`,
          hint = { action: key("beacon")! },
          wide = Math.min(w - 32, buttonWidth(ui, label, { hint }));
        drawButton(
          ui,
          "come-back-at-beacon",
          label,
          { x: (w - wide) / 2, y, w: wide, h: 44 },
          () => comeBackAt?.(beacon.id, !beacon.chosen),
          {
            align: "center",
            fontSize: 16,
            hint,
            variant: beacon.chosen ? "secondary" : "primary",
            disabled: !state.connected || !comeBackAt,
            reason: "Waiting for the connection.",
          },
        );
        y += 52;
      }
      if (state.rescue)
        drawRescue(
          ui,
          { x: r.x, y, w: r.w },
          state.rescue,
          true,
          callTow,
          wallMicros(),
          key("tow"),
        );
      // Keep the countdown ticking until the server respawns the character.
      animating = true;
    }
    if (animating) requestAnimationFrame(redraw);
    return feedbackTop;
  };
}

/** Server projections include reachable freight alongside carried inventory. */
export function carriedRefills(
  definitionId?: string,
  inventory?: InventoryState,
) {
  const ids = compatibleAmmoItemIds(definitionId ?? "");
  if (!inventory || !ids.length) return undefined;
  return inventory.items.reduce((n, item) => {
    if (!ids.includes(item.definitionId) || item.equipmentSlot) return n;
    return inventory.containers.some(
      (c) => c.id === item.containerId && c.carried,
    )
      ? n + (item.quantity ?? 1)
      : n;
  }, 0);
}

/** A reload in page time, from the energy the gun had when it began. */
export interface ReloadReading {
  from: number;
  startedAt: number;
  until: number;
  /** Half Load: the reload key stops it early. */
  canStop?: boolean;
}
export function combatSupplyLine(
  weapon: {
    definitionId?: string;
    spares?: number;
    energy: number;
    capacity: number;
    shotCost: number;
    /** Rounds that a stopped reload left with the gun (Half Load), as energy. */
    kept?: number;
    note?: string;
    reload?: ReloadReading;
  },
  inventory?: InventoryState,
  now = performance.now(),
) {
  const { reload } = weapon,
    reloading = !!reload && now < reload.until;
  // The server counts a gun as full from the start of its reload. Show the rounds that are in.
  const energy = reloading
    ? stoppedReload(
        reload.from,
        weapon.energy,
        weapon.shotCost,
        (now - reload.startedAt) / (reload.until - reload.startedAt),
      )
    : weapon.energy;
  const supply = weaponSupplySummary(
    weapon.definitionId ?? "",
    energy,
    weapon.capacity,
    weapon.shotCost,
  );
  const magazine = supply.supplyKind === "magazine";
  const finite = supply.supplyKind !== "charge";
  const remaining =
    weapon.spares ?? carriedRefills(weapon.definitionId, inventory);
  const count = magazine
    ? supply.current + " / " + supply.max + " rounds"
    : (finite ? "Battery " : "Charge ") + supply.current + " / " + supply.max;
  const kept =
    Math.floor((weapon.kept ?? 0) / (magazine ? weapon.shotCost : 1) + 1e-9) ||
    0;
  const spares = [
    ...(kept ? [kept + " kept"] : []),
    ...(remaining ? [remaining + " spare"] : []),
  ];
  const status = reloading
    ? "Reloading…" + (reload.canStop ? " · R stop" : "")
    : finite && remaining !== undefined
      ? spares.length
        ? [...spares, "R reload"].join(" · ")
        : "No spares"
      : weapon.note;
  return {
    text: count + (status ? " · " + status : ""),
    /** The same in pieces: the figure, and what else there is to know. */
    count: count.replace(" rounds", ""),
    status,
    ratio: supply.current / Math.max(1, supply.max),
    empty: energy < weapon.shotCost,
    reloading,
    suffix: finite ? supply.calibreShortLabel : "",
  };
}
