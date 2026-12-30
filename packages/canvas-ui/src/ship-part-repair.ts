/** Repairs by hand in the ship systems window (#422): a damaged part, and a patch without material. */
import { drawMeter } from "./kit/charts/meters";
import { drawFactList } from "./kit/data/facts";
import { drawButton, drawText } from "./kit/display";
import { actionText, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Row = Pick<Rect, "x" | "y" | "w">;
/** Work by hand on a damaged part, standing beside it. */
export interface PartRepairInfo {
  /** What the server calls the part. */
  readonly targetId: string;
  /** 0 to 1; nothing left means broken. */
  readonly condition: number;
  readonly distanceM: number;
  readonly reachM: number;
  readonly kitsNeeded: number;
  readonly kitsHave: number;
  /** Seconds that the work takes. */
  readonly patchS: number;
  readonly repairS: number;
  /** Cannibalise: parts of the same kind that can be stripped for this one. */
  readonly donors?: readonly {
    readonly id: string;
    readonly name: string;
    readonly condition: number;
  }[];
  /** Drone Foreman: whether the drones of this ship fix this part first. Only once learned. */
  readonly dronesFirst?: boolean;
}
interface Hands {
  readonly ready: boolean;
  /** Start the work; without kits it is an emergency patch. */
  readonly work?: (targetId: string, withKits: boolean) => void;
  /** Cannibalise: move the health of another part into this one. */
  readonly strip?: (targetId: string, donorId: string) => void;
  /** Drone Foreman: send the drones here first, or let them choose again. */
  readonly aimDrones?: (targetId: string, first: boolean) => void;
}

/** An emergency patch: time, no material. Returns the height used. */
export function drawPatchButton(
  ui: CanvasUI,
  r: Row,
  { targetId, seconds }: { targetId: string; seconds: number },
  note: string,
  { ready, inReach, work }: Hands & { readonly inReach: boolean },
) {
  const patchLabel = `Patch · ${Math.round(seconds)} s`;
  drawButton(
    ui,
    "patch-by-hand-" + targetId,
    nameText(patchLabel),
    {
      x: r.x,
      y: r.y,
      w: ui.phone ? r.w : Math.min(200, r.w),
      h: ui.phone ? 48 : 36,
    },
    () => work?.(targetId, false),
    {
      icon: "patch",
      disabled: !ready || !inReach,
      reason: inReach ? undefined : "Go closer to the damage.",
      fontSize: 14,
      a11y: { label: patchLabel },
    },
  );
  let y = r.y + (ui.phone ? 56 : 44);
  for (const line of ui.wrap(note, r.w, 14, "body")) {
    drawText(ui, line.trimEnd(), r.x, y, {
      size: 14,
      face: "body",
      color: palette.muted,
    });
    y += 18;
  }
  return y + 8 - r.y;
}

/** Condition, reach and material of a part, and what can be done about it. */
export function drawPartRepair(
  ui: CanvasUI,
  r: Row,
  repair: PartRepairInfo,
  { ready, work, strip, aimDrones }: Hands,
) {
  const { targetId, condition, distanceM, reachM } = repair,
    left = Math.round(condition * 100),
    inReach = distanceM <= reachM,
    enough = repair.kitsHave >= repair.kitsNeeded;
  let y = r.y;
  y +=
    drawMeter(
      ui,
      { x: r.x, y, w: r.w, h: 36 },
      {
        label: "CONDITION",
        value: left,
        max: 100,
        valueText: `${left} %`,
        warnAt: 0.75,
        dangerAt: 0.5,
        direction: "low-bad",
      },
    ) + 10;
  y +=
    drawFactList(
      ui,
      { x: r.x, y, w: r.w, h: 0 },
      [
        {
          label: "Reach",
          value: Number.isFinite(distanceM)
            ? `${distanceM.toFixed(1)} / ${reachM.toFixed(1)} m`
            : "Not aboard",
        },
        {
          label: "Patch kits",
          value: `${repair.kitsNeeded} needed · you have ${repair.kitsHave}`,
        },
      ],
      { size: 14 },
    ) + 12;
  if (!work) return y + 8 - r.y;
  const repairLabel = `Repair · ${Math.round(repair.repairS)} s`;
  drawButton(
    ui,
    "repair-by-hand-" + targetId,
    nameText(repairLabel),
    {
      x: r.x,
      y,
      w: ui.phone ? r.w : Math.min(200, r.w),
      h: ui.phone ? 48 : 36,
    },
    () => work(targetId, true),
    {
      variant: "primary",
      icon: "weld",
      disabled: !ready || !inReach || !enough,
      reason: !inReach
        ? "Go closer to the damage."
        : enough
          ? undefined
          : "Not enough patch kits in your bag or aboard.",
      fontSize: 14,
      a11y: { label: repairLabel },
    },
  );
  y += ui.phone ? 56 : 46;
  if (condition <= 0)
    y += drawPatchButton(
      ui,
      { ...r, y },
      { targetId, seconds: repair.patchS },
      "It works again, at half its strength. Needs no material.",
      { ready, inReach, work },
    );
  if (aimDrones && repair.dronesFirst !== undefined) {
    const first = repair.dronesFirst,
      dronesLabel = first ? "Let the drones choose" : "Drones here first";
    drawButton(
      ui,
      "drones-first-" + targetId,
      nameText(dronesLabel),
      {
        x: r.x,
        y,
        w: ui.phone ? r.w : Math.min(200, r.w),
        h: ui.phone ? 48 : 36,
      },
      () => aimDrones(targetId, !first),
      {
        icon: "wrench",
        disabled: !ready,
        fontSize: 14,
        a11y: { label: dronesLabel },
      },
    );
    y += ui.phone ? 56 : 44;
  }
  if (strip && repair.donors?.length) {
    for (const donor of repair.donors) {
      const stripSpoken = `Strip ${donor.name} · ${Math.round(donor.condition * 100)} %`;
      drawButton(
        ui,
        `strip-${donor.id}-for-${targetId}`,
        actionText(
          "Strip",
          `${donor.name} · ${Math.round(donor.condition * 100)} %`,
        ),
        {
          x: r.x,
          y,
          w: ui.phone ? r.w : Math.min(320, r.w),
          h: ui.phone ? 48 : 36,
        },
        () => strip(targetId, donor.id),
        {
          icon: "wrench",
          disabled: !ready || !inReach,
          reason: inReach ? undefined : "Go closer to the damage.",
          fontSize: 14,
          a11y: { label: stripSpoken },
        },
      );
      y += ui.phone ? 56 : 42;
    }
    for (const line of ui.wrap(
      "Its health moves into this part, and the stripped part is dead.",
      r.w,
      14,
      "body",
    )) {
      drawText(ui, line.trimEnd(), r.x, y, {
        size: 14,
        face: "body",
        color: palette.muted,
      });
      y += 18;
    }
  }
  return y + 8 - r.y;
}
