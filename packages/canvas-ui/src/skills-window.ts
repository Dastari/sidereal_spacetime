/**
 * The Skills window and the experience message (#471). The server owns every number here: this file
 * only words the accepted rows, using the same rules (`@sidereal/sim/progression`) the server runs.
 */
import {
  EXPERIENCE,
  SKILLS,
  SKILL_RANKS,
  TALENTS,
  type SkillDefinition,
  type SkillId,
} from "@sidereal/content/progression";
import {
  levelProgress,
  pointsAt,
  pointsSpent,
  skillProgress,
  talentRefusal,
} from "@sidereal/sim/progression";
import { drawHudIcon, type HudIcon } from "./hud-icons";
import { createScrollArea } from "./kit/data/scroll-area";
import { clampWindow, type Rect } from "./layout";
import { palette, rgba, type CanvasUI } from "./toolkit";

/** Accepted progress of the player's character, as the client reads it. */
export interface ProgressState {
  characterId: string;
  experience: number;
  /** Experience earned in each skill. */
  skills: Readonly<Partial<Record<SkillId, number>>>;
  owned: readonly string[];
  /** Double experience left today. */
  dayBonusLeft: number;
  /** The latest paid deed. `sequence` grows by one each time. */
  gain?: { sequence: number; deed: string; skill: string; amount: number };
}
export interface ProgressActions {
  learnTalent?: (node: string) => void;
  resetTalents?: () => void;
}

const number = new Intl.NumberFormat("en-US");
const ICONS: Record<SkillId, HudIcon> = {
  combat: "crosshair",
  medicine: "medkit",
  exploration: "scan",
  piloting: "ship",
  gunnery: "guns",
  engineering: "repair",
  industry: "cargo",
};
/** Skills a player can use today come first. */
const ready = (skill: SkillDefinition) =>
  !!skill.trainedBy || TALENTS.some((n) => n.branch === skill.id && n.effect);
const ORDER = [
  ...SKILLS.filter(ready),
  ...SKILLS.filter((skill) => !ready(skill)),
];

export function progressSummary(state: ProgressState) {
  const { level, into, step } = levelProgress(state.experience);
  const spent = pointsSpent(state.owned);
  return {
    level,
    into,
    step,
    spent,
    free: Math.max(0, pointsAt(level) - spent),
  };
}
const points = (n: number) => n + (n === 1 ? " point" : " points");

export function createSkillsWindow(ui: CanvasUI, actions: ProgressActions) {
  const area = createScrollArea(ui, "skills", { label: "Skills" });
  let open = false,
    position: Rect | undefined;
  const close = () => {
    open = false;
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
  };
  /** Draws from `y` down and returns where it ended. */
  function paragraph(
    value: string,
    r: { x: number; y: number; w: number },
    size: number,
    color: string,
  ) {
    ui.paragraph(value, { ...r, h: 0 }, size, color);
    return r.y + ui.wrap(value, r.w, size, "body").length * (size + 6);
  }
  function card(
    skill: SkillDefinition,
    r: Rect,
    state: ProgressState,
    level: number,
    pending: boolean,
    paint: boolean,
  ): number {
    const live = ready(skill);
    const rank = skillProgress(state.skills[skill.id] ?? 0);
    const x = r.x + 14,
      w = r.w - 28;
    if (paint) {
      ui.panel(r, false, live ? palette.blue : palette.line);
      drawHudIcon(ui, { x, y: r.y + 11, w: 22, h: 22 }, ICONS[skill.id], {
        color: live ? palette.blue : palette.muted,
        glow: live,
      });
      ui.text(
        skill.name,
        x + 31,
        r.y + 11,
        19,
        live ? palette.text : palette.muted,
        w - 125,
      );
      ui.ctx.save();
      ui.ctx.textAlign = "right";
      ui.text(
        skill.trainedBy
          ? `Rank ${rank.rank} of ${SKILL_RANKS.max}`
          : "No ranks yet",
        x + w,
        r.y + 14,
        14,
        palette.muted,
        115,
      );
      ui.ctx.restore();
    }
    let y = r.y + 42;
    const say = (value: string, size: number, color: string, width = w) => {
      if (paint)
        return void (y = paragraph(value, { x, y, w: width }, size, color));
      y += ui.wrap(value, width, size, "body").length * (size + 6);
    };
    if (skill.trainedBy) {
      if (paint)
        ui.bar(
          { x, y, w, h: 9 },
          rank.step ? rank.into / rank.step : 1,
          palette.blue,
        );
      y += 17;
      say(
        (rank.step
          ? `${number.format(rank.into)} / ${number.format(rank.step)}. `
          : "Highest rank. ") + `Train it: ${skill.trainedBy}.`,
        13,
        palette.muted,
      );
      say(`Each rank: ${skill.perRank}.`, 13, palette.muted);
      y += 6;
    }
    for (const node of TALENTS.filter((n) => n.branch === skill.id)) {
      const have = state.owned.includes(node.id);
      const refusal = talentRefusal(node.id, new Set(state.owned), level);
      if (paint) {
        ui.ctx.save();
        ui.ctx.fillStyle = rgba(palette.line, 0.6);
        ui.ctx.fillRect(x, y, w, 1);
        ui.ctx.restore();
      }
      y += 10;
      const button = node.effect ? 104 : 0;
      if (paint) {
        ui.text(
          node.name,
          x,
          y,
          17,
          have ? palette.green : node.effect ? palette.text : palette.muted,
          w - button - 10,
        );
        if (button)
          ui.button(
            "learn-" + node.id,
            have ? "Learned" : "Learn",
            { x: x + w - button, y: y - 2, w: button, h: 44 },
            () => actions.learnTalent?.(node.id),
            {
              variant: have ? "success" : refusal ? "secondary" : "primary",
              caption: have ? undefined : points(node.cost),
              disabled: have || !!refusal || pending || !actions.learnTalent,
              description:
                (have ? `${node.name} learned. ` : `Learn ${node.name}. `) +
                node.text +
                (refusal && !have ? ` ${refusal}.` : ""),
            },
          );
      }
      const top = y;
      y += 24;
      say(node.text, 14, palette.text, w - (button && button + 12));
      say(node.why, 13, palette.muted, w - (button && button + 12));
      y = Math.max(y, top + (button ? 48 : 0));
      if (!node.effect) say("Not in the game yet.", 13, palette.gold);
      y += 4;
    }
    return y + 8 - r.y;
  }
  return {
    get open() {
      return open;
    },
    show() {
      open = true;
      area.scrollTo({ y: 0 });
      ui.focus = "";
      ui.invalidate();
    },
    close,
    scroll: (delta: number) => void area.scrollBy(0, delta),
    draw(state: ProgressState, pending: boolean, error: string) {
      ui.modal = true;
      ui.setWorldCursor("default");
      const r = clampWindow(
        {
          x: position?.x ?? (ui.width - 860) / 2,
          y: position?.y ?? (ui.height - 660) / 2,
          w: 860,
          h: 660,
        },
        ui.width,
        ui.height,
      );
      ui.windowFrame(
        "skills",
        "Skills",
        r,
        true,
        (dx, dy) => {
          position = { ...r, x: r.x + dx, y: r.y + dy };
          ui.invalidate();
        },
        close,
        { touch: ui.width < 700 || ui.height < 500 },
      );
      const { level, into, step, free, spent } = progressSummary(state);
      const inner = { x: r.x + 14, y: r.y + 52, w: r.w - 28, h: r.h - 62 };
      area.draw(inner, (view) => {
        const { x, w } = view;
        let y = view.y;
        const c = ui.ctx;
        ui.text(`Level ${level}`, x, y, 28, palette.text, w * 0.4);
        c.save();
        c.textAlign = "right";
        ui.text(
          step
            ? `${number.format(into)} / ${number.format(step)} to level ${level + 1}`
            : "Highest level",
          x + w,
          y + 10,
          15,
          palette.muted,
          w * 0.6 - 8,
        );
        c.restore();
        y += 38;
        ui.bar({ x, y, w, h: 12 }, step ? into / step : 1, palette.green);
        y += 21;
        y = paragraph(
          state.dayBonusLeft > 0
            ? `The next ${number.format(state.dayBonusLeft)} experience you earn today counts double.`
            : `You have had today's double experience. It returns at 00:00 UTC.`,
          { x, y, w },
          13,
          palette.muted,
        );
        y += 8;
        if (error) y = paragraph(error, { x, y, w }, 14, palette.red) + 6;
        ui.text(
          free ? `${points(free)} to spend` : "No points to spend",
          x,
          y + 12,
          19,
          free ? palette.gold : palette.muted,
          w - 140,
        );
        ui.button(
          "skills-reset",
          "Take back",
          { x: x + w - 128, y, w: 128, h: 44 },
          () => actions.resetTalents?.(),
          {
            disabled: !spent || pending || !actions.resetTalents,
            caption: spent ? points(spent) : undefined,
            description: "Take back every point you have spent",
            confirmation: {
              title: "Take back your points?",
              message:
                "You forget every skill you bought and can spend the points again. It is free. Level and ranks stay.",
              accept: "Take back " + points(spent),
            },
          },
        );
        y += 56;
        const columns = w >= 640 ? 2 : 1,
          gap = 10,
          width = (w - gap * (columns - 1)) / columns;
        for (let i = 0; i < ORDER.length; i += columns) {
          const row = ORDER.slice(i, i + columns);
          const height = Math.max(
            ...row.map((skill) =>
              card(
                skill,
                { x, y, w: width, h: 0 },
                state,
                level,
                pending,
                false,
              ),
            ),
          );
          row.forEach((skill, n) =>
            card(
              skill,
              { x: x + n * (width + gap), y, w: width, h: height },
              state,
              level,
              pending,
              true,
            ),
          );
          y += height + gap;
        }
        y = paragraph(
          `Experience comes from new map areas (${EXPERIENCE.mapArea}), first visits to stations (${EXPERIENCE.station}), the Sentinel (${EXPERIENCE.sentinel}) and enemy ships (${EXPERIENCE.ship.S} to ${EXPERIENCE.ship.XL}).`,
          { x, y: y + 2, w },
          13,
          palette.muted,
        );
        return y - view.y + 4;
      });
    },
  };
}

const SHOW_MS = 4500;
/** A short message for each new gain. Deeds from before the page opened say nothing. */
export function createGainMessage() {
  let character = "",
    seen = 0,
    level = 0,
    shown: { title: string; detail: string; until: number } | undefined;
  return {
    read(state: ProgressState | undefined, now = performance.now()) {
      if (!state) return undefined;
      const sequence = state.gain?.sequence ?? 0;
      const current = levelProgress(state.experience).level;
      if (state.characterId !== character) {
        character = state.characterId;
        shown = undefined;
      } else if (sequence > seen && state.gain) {
        const { deed, amount, skill } = state.gain;
        const name = SKILLS.find((s) => s.id === skill)?.name;
        const up = current > level;
        shown = {
          title: up ? `Level ${current}. You have a new skill point` : deed,
          detail:
            (up ? deed + ". " : "") +
            `+${number.format(amount)} experience` +
            (name ? ` · ${name}` : ""),
          until: now + SHOW_MS,
        };
      }
      seen = sequence;
      level = current;
      return shown && now < shown.until ? shown : undefined;
    },
  };
}
export function drawGainMessage(
  ui: CanvasUI,
  top: number,
  message: { title: string; detail: string; until: number },
) {
  const w = Math.min(380, ui.width - 24);
  const r = { x: (ui.width - w) / 2, y: top, w, h: 58 };
  ui.panel(r, true, palette.gold);
  ui.text(message.title, r.x + 14, r.y + 9, 17, palette.text, w - 28);
  ui.text(message.detail, r.x + 14, r.y + 33, 14, palette.gold, w - 28);
  ui.wake(Math.max(50, message.until - performance.now()));
  return r;
}
