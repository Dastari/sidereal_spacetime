/**
 * The Skills window and the experience message (#471). The server owns every number here: this file
 * only words the accepted rows, using the same rules (`@sidereal/sim/progression`) the server runs.
 */
import { GUN_PLATFORM_NAME } from "@sidereal/content/display-names";
import {
  LEVELS,
  EXPERIENCE,
  LINK_POINTS,
  SKILLS,
  SKILL_RANKS,
  TALENTS,
  talentLive,
  type SkillDefinition,
  type SkillId,
  type SkillPart,
  type TalentNode,
} from "@sidereal/content/progression";
import { skillPart } from "@sidereal/content/skill-parts";
import { abilityOf } from "@sidereal/sim/abilities";
import {
  levelProgress,
  pointsAt,
  pointsSpent,
  skillProgress,
  talentRefusal,
} from "@sidereal/sim/progression";
import { skillSigns as ICONS } from "./skill-link";
import { drawMeterBar } from "./kit/charts/meters";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawBadge,
  drawButton,
  drawCallout,
  drawIcon,
  drawSeparator,
  drawSurface,
  drawText,
  nameText,
} from "./kit/display";
import { hintWords } from "./kit/display/input-hint";
import { ABILITY_ACTIONS } from "./ability-bar";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";

/** Accepted progress of the player's character, as the client reads it. */
export interface ProgressState {
  characterId: string;
  experience: number;
  /** Experience earned in each skill. */
  skills: Readonly<Partial<Record<SkillId, number>>>;
  owned: readonly string[];
  /** Double experience left today. */
  dayBonusLeft: number;
  /** Skills with a button: the key each one lies on (-1: none) and when it can be used again, in
   * page time. */
  abilities?: readonly AbilityState[];
  /** The latest paid deed. `sequence` grows by one each time. */
  gain?: { sequence: number; deed: string; skill: string; amount: number };
  /** What the ship of the player has of the parts that skills need. Undefined while it is not
   * known, for example on a station before they have been aboard. */
  shipParts?: readonly SkillPart[];
  /** Names of everything won in an arena so far. */
  prizes?: readonly string[];
}
export interface AbilityState {
  id: string;
  slot: number;
  readyAt: number;
  /** Monotonic `performance.now()` ms when the wait started (defaults to `readyAt - waitMs`). */
  startedAt?: number;
  /** A medkit is set in advance. */
  armed?: boolean;
}
export interface ProgressActions {
  /** Put an ability on one of its keys. */
  readyAbility?: (ability: string, slot: number) => void;
  learnTalent?: (node: string) => void;
  resetTalents?: () => void;
}

const number = new Intl.NumberFormat("en-US");
/** The card with the skills that join two branches. It has no ranks. */
interface LinksCard {
  readonly id: "links";
  readonly name: string;
}
const LINKS: LinksCard = { id: "links", name: "Links" };
/** Skills a player can use today come first. */
const ready = (skill: SkillDefinition) =>
  !!skill.trainedBy ||
  TALENTS.some((n) => n.branch === skill.id && !n.joins && talentLive(n));
const ORDER = [
  ...SKILLS.filter(ready),
  ...SKILLS.filter((skill) => !ready(skill)),
  LINKS,
];
const nameOf = (id: SkillId) => SKILLS.find((skill) => skill.id === id)!.name;

export function progressSummary(state: ProgressState) {
  const { level, into, step } = levelProgress(state.experience, LEVELS);
  const spent = pointsSpent(state.owned);
  return {
    level,
    into,
    step,
    owned: state.owned,
    spent,
    free: Math.max(0, pointsAt(level) - spent),
  };
}
const points = (n: number) => n + (n === 1 ? " point" : " points");

/** What the skill needs on a ship, unless the ship of the player has it. */
export function partLines(
  { uses, masters }: Pick<TalentNode, "uses" | "masters">,
  shipParts: ProgressState["shipParts"],
) {
  if (!uses || shipParts?.includes(uses)) return [];
  const { name, help } = skillPart(uses),
    lacks = !!shipParts,
    first = `Needs ${name}.${lacks ? " Your ship has none." : ""}`;
  return [
    { text: first, lacks },
    // What masters a skill stands right below it, which has said this already.
    ...(help && !masters ? [{ text: help, lacks: false }] : []),
  ];
}

const ID = "skills";
export function createSkillsWindow(
  ui: CanvasUI,
  actions: ProgressActions,
  share?: (node: TalentNode) => void,
) {
  let target = "",
    jump = false,
    offset = 0;
  const area = createScrollArea(ui, "skills-page", { label: "skills" });
  const manager = createWindowManager(ui);
  let open = false;
  const close = () => {
    open = false;
    manager.close(ID, true);
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
  };
  const LINE = 6;
  const tall = (value: string, width: number, size: number) =>
    ui.wrap(value, width, size, "body").length * (size + LINE);
  /** Returns its height. */
  function prose(value: string, r: Rect, size: number, color: string) {
    ui.paragraph(value, r, size, color);
    return tall(value, r.w, size);
  }

  /** One skill with its ranks and its nodes. Without a viewport it only measures. */
  function card(
    card: SkillDefinition | LinksCard,
    r: Rect,
    state: ProgressState,
    level: number,
    pending: boolean,
    viewport?: Rect,
  ): number {
    // Keep a line of overscan. Always lay out the full page and register
    // its controls so a key or controller can scroll to an unseen skill.
    const visible = (y: number, height: number) =>
      viewport &&
      y + height > viewport.y - 26 &&
      y < viewport.y + viewport.h + 26;
    const skill = card.id === "links" ? undefined : card,
      live = !skill || ready(skill);
    const { free } = progressSummary(state);
    const rank = skillProgress(
      skill ? (state.skills[skill.id] ?? 0) : 0,
      SKILL_RANKS,
    );
    const x = r.x + 16,
      w = r.w - 32;
    let y = r.y + 14;
    const say = (value: string, size: number, color: string, width = w) => {
      const height = tall(value, width, size);
      if (visible(y, height))
        ui.paragraph(value, { x, y, w: width, h: 0 }, size, color);
      y += height;
    };
    if (visible(r.y, r.h))
      drawSurface(ui, r, { kind: live ? "raised" : "inset" });
    if (visible(y, 24)) {
      drawIcon(ui, { x, y, w: 24, h: 24 }, ICONS[card.id], {
        color: live ? palette.blue : palette.muted,
      });
      drawText(ui, card.name, x + 34, y + 1, {
        name: true,
        size: 20,
        color: live ? palette.text : palette.muted,
        width: w - 150,
      });
      drawText(
        ui,
        skill?.trainedBy ? `Rank ${rank.rank} of ${SKILL_RANKS.max}` : "",
        x + w,
        y + 5,
        { size: 14, color: palette.muted, align: "right", width: 110 },
      );
    }
    y += 36;
    if (!skill) {
      say(
        `Each link joins two skills. It needs ${LINK_POINTS} points in both of them.`,
        14,
        palette.muted,
      );
      y += 6;
    }
    if (skill?.trainedBy) {
      if (visible(y, 8))
        drawMeterBar(
          ui,
          { x, y, w, h: 8 },
          rank.step ? rank.into / rank.step : 1,
          palette.blue,
        );
      y += 16;
      if (rank.step)
        say(
          `${number.format(rank.into)} of ${number.format(rank.step)} to rank ${rank.rank + 1}`,
          14,
          palette.text,
        );
      say(`Train it: ${skill.trainedBy}.`, 14, palette.muted);
      say(
        skill.rankOnly ? skill.perRank + "." : `Each rank: ${skill.perRank}.`,
        14,
        palette.muted,
      );
      y += 6;
    }
    /** The words of a node, and the button that buys it. */
    const offer = (node: TalentNode, title: string, badge: string) => {
      const have = state.owned.includes(node.id),
        live = talentLive(node);
      const refusal = have
        ? undefined
        : talentRefusal(node.id, new Set(state.owned), level);
      const side = live ? 118 : 0,
        top = y,
        width = w - (side && side + 14);
      if (viewport && target === node.id) offset = y - viewport.y + area.y;
      const heading = ui.wrap(
        title,
        w - (side || 130) - 12,
        node.masters ? 15 : 18,
        "label",
      );
      if (visible(y, 44 + heading.length * 22)) {
        heading.forEach((line, i) =>
          drawText(ui, line, x, y + i * 22, {
            name: !node.masters,
            size: node.masters ? 15 : 18,
            color:
              target === node.id
                ? palette.gold
                : live && !node.masters
                  ? palette.text
                  : palette.muted,
            width: w - (side || 130) - 12,
          }),
        );
        if (have)
          drawBadge(ui, x + w, y, badge, {
            tone: "success",
            icon: "check",
            align: "right",
          });
        else if (!live)
          drawBadge(ui, x + w, y, "Not in the game yet", {
            tone: "warning",
            align: "right",
          });
      }
      const disabled = !!refusal || pending || !actions.learnTalent;
      if (viewport && !have && live && (!disabled || visible(y, 44))) {
        const verb = node.masters ? "Master" : "Learn";
        drawButton(
          ui,
          "learn-" + node.id,
          node.cost === 1 ? verb : `${verb} · ${node.cost}`,
          { x: x + w - side, y, w: side, h: 44 },
          () => actions.learnTalent?.(node.id),
          {
            variant: refusal ? "secondary" : "primary",
            disabled,
            reason: refusal,
            description: `${verb} ${node.name} for ${points(node.cost)}. ${node.text}`,
          },
        );
      }
      y += (heading.length - 1) * 22 + (node.masters ? 22 : 26);
      if (node.joins)
        say(node.joins.map(nameOf).join(" and "), 14, palette.blue, width);
      say(node.text, 15, live ? palette.text : palette.muted, width);
      if (node.why) say(node.why, 14, palette.muted, width);
      for (const { text, lacks } of partLines(node, state.shipParts))
        say(text, 14, lacks ? palette.gold : palette.muted, width);
      // The window's head says when no points are left; a mastery stands below the skill it needs.
      const missing = node.needs.some((need) => !state.owned.includes(need));
      if (live && refusal && (missing ? !node.masters : free > 0))
        say(`${refusal}.`, 14, palette.gold, width);
      y = Math.max(y, top + (side ? 50 : 0)) + 4;
    };
    /** Which key a learned ability lies on. */
    const keys = (id: string) => {
      const ability = abilityOf(id);
      if (!ability || !state.owned.includes(id)) return;
      const slot = state.abilities?.find((a) => a.id === id)?.slot ?? -1;
      if (viewport) {
        let left = x;
        left +=
          drawText(
            ui,
            slot < 0
              ? `Pick a key for ${ability.name}`
              : `${ability.name} is on key`,
            x,
            y + 14,
            {
              size: 14,
              color: palette.muted,
              width: w - 3 * 52,
            },
          ) + 12;
        ABILITY_ACTIONS[ability.seat].forEach((action, n) => {
          const key = hintWords(ui, { action });
          drawButton(
            ui,
            `ability-key-${id}-${n}`,
            // Two controller buttons have no room here: the place, then.
            key.length < 3 ? key : String(n + 1),
            { x: left + n * 48, y, w: 44, h: 44 },
            () => {
              if (n !== slot) actions.readyAbility?.(id, n);
            },
            {
              selected: n === slot,
              disabled: pending || !actions.readyAbility,
              description:
                n === slot
                  ? `${ability.name} is on ${key}`
                  : `Put ${ability.name} on ${key}`,
            },
          );
        });
      }
      y += 52;
    };
    const nodes = TALENTS.filter((n) =>
      skill ? n.branch === skill.id && !n.masters && !n.joins : !!n.joins,
    );
    for (const node of [
      ...nodes.filter((n) => !n.final),
      ...nodes.filter((n) => n.final),
    ]) {
      if (node.final && node === nodes.find((n) => n.final)) {
        y += 4;
        if (visible(y, 26))
          drawText(ui, "Final skill: choose one of two", x, y, {
            size: 15,
            color: palette.gold,
            width: w,
          });
        y += 26;
      }
      if (visible(y, 1)) drawSeparator(ui, { x, y, w, h: 1 });
      y += 12;
      const start = y;
      offer(node, node.name, "Learned");
      if (share) {
        if (viewport) {
          const action = () => share(node);
          ui.hits.push({
            id: "skill-" + node.id,
            label: node.name + ", Shift-click to link in chat",
            skipTab: true,
            rect: { x, y: start, w: w - 132, h: y - start },
            action: (e) => {
              if (e?.shiftKey) action();
            },
          });
          drawButton(
            ui,
            "share-" + node.id,
            "Link in chat",
            { x, y, w: 136, h: ui.phone ? 44 : 34 },
            action,
            {
              icon: "link",
              fontSize: 14,
              description: "Link " + node.name + " in chat",
            },
          );
        }
        y += ui.phone ? 50 : 40;
      }
      keys(node.id);
      const master = TALENTS.find((n) => n.masters === node.id);
      if (!master) continue;
      offer(master, "Mastered", "Mastered");
      keys(master.id);
    }
    return y + 8 - r.y;
  }

  function draw(r: Rect, state: ProgressState, pending = false, error = "") {
    const { level, into, step, free, spent } = progressSummary(state);
    area.draw(r, (view) => {
      const { x, w } = view;
      let y = view.y + 2;
      const name = drawText(ui, `Level ${level}`, x, y, { size: 28 });
      drawText(
        ui,
        step
          ? `${number.format(into)} of ${number.format(step)} to level ${level + 1}`
          : "Highest level",
        x + w,
        y + 11,
        {
          size: 15,
          color: palette.muted,
          align: "right",
          width: w - name - 12,
        },
      );
      y += 38;
      drawMeterBar(
        ui,
        { x, y, w, h: 12 },
        step ? into / step : 1,
        palette.green,
      );
      y += 22;
      y += prose(
        state.dayBonusLeft > 0
          ? `The next ${number.format(state.dayBonusLeft)} experience you earn today counts double.`
          : "You have had today's double experience. It returns at 00:00 UTC.",
        { x, y, w, h: 0 },
        14,
        palette.muted,
      );
      y += 8;
      if (error)
        y +=
          drawCallout(
            ui,
            "skills-error",
            { x, y, w, h: 0 },
            { tone: "danger", title: error },
          ) + 10;
      drawText(
        ui,
        free ? `${points(free)} to spend` : "No points to spend",
        x,
        y + (free || !step ? 12 : 1),
        {
          size: 20,
          color: free ? palette.gold : palette.muted,
          width: w - 176,
        },
      );
      if (!free && step)
        drawText(ui, `Level ${level + 1} brings the next one`, x, y + 26, {
          size: 14,
          color: palette.muted,
          width: w - 176,
        });
      const back = `Take back ${points(spent)}`;
      drawButton(
        ui,
        "skills-reset",
        spent ? back : "Take back points",
        { x: x + w - 164, y, w: 164, h: 44 },
        () => actions.resetTalents?.(),
        {
          fontSize: 16,
          disabled: !spent || pending || !actions.resetTalents,
          reason: spent ? undefined : "You have no spent points",
          confirmation: {
            title: "Take back your points?",
            message:
              "You forget every skill you bought and can spend the points again. It is free. Level and ranks stay.",
            accept: back,
          },
        },
      );
      y += 58;
      const columns = w >= 640 ? 2 : 1,
        gap = 12,
        width = (w - gap * (columns - 1)) / columns;
      for (let i = 0; i < ORDER.length; i += columns) {
        const row = ORDER.slice(i, i + columns);
        const height = Math.max(
          ...row.map((skill) =>
            card(skill, { x, y, w: width, h: 0 }, state, level, pending),
          ),
        );
        row.forEach((skill, n) =>
          card(
            skill,
            { x: x + n * (width + gap), y, w: width, h: height },
            state,
            level,
            pending,
            view.viewport,
          ),
        );
        y += height + gap;
      }
      y += prose(
        `Experience comes from quests, patrols (${EXPERIENCE.patrol}), new map areas (${EXPERIENCE.mapArea}) and stations (${EXPERIENCE.station}), enemy ships (${EXPERIENCE.ship.S} to ${EXPERIENCE.ship.XL}) and the ${GUN_PLATFORM_NAME} (${EXPERIENCE.sentinel}), mining, machine batches (${EXPERIENCE.batch}, the first of each kind ${EXPERIENCE.firstBatch}), new parts on a ship (${EXPERIENCE.fitPart}), and goods you sell that you did not buy in a shop. One hour pays ${number.format(EXPERIENCE.hourlyLimit)} at most.`,
        { x, y: y + 2, w, h: 0 },
        14,
        palette.muted,
      );
      return y - view.y + 6;
    });
    if (jump) {
      jump = false;
      area.scrollTo({ y: offset - 14 });
    }
  }
  return {
    get open() {
      return open;
    },
    show(id = "") {
      target = id;
      jump = !!id;
      open = true;
      area.scrollTo({ y: 0 });
      ui.focus = "";
      ui.invalidate();
    },
    close,
    scroll: (delta: number) => void area.scrollBy(0, delta),
    /** The page alone, for the gallery. */
    page: draw,
    draw(state: ProgressState, pending: boolean, error: string) {
      ui.modal = true;
      ui.setWorldCursor("default");
      const w = Math.min(880, ui.width - 16),
        h = Math.min(700, ui.height - 16);
      const rect = {
        x: Math.max(8, (ui.width - w) / 2),
        y: Math.max(8, (ui.height - h) / 2),
        w,
        h,
      };
      if (!manager.isOpen(ID)) manager.open(ID, rect);
      manager.draw([
        {
          id: ID,
          title: "Skills",
          icon: (ui, r, color) => drawIcon(ui, r, "star", { color }),
          rect,
          minimumWidth: 320,
          minimumHeight: 300,
          minimizable: false,
          onClose: () => open && close(),
          draw: ({ viewport }) => draw(viewport, state, pending, error),
        },
      ]);
    },
  };
}

const SHOW_MS = 4500;
/** A short message for each new gain. Deeds from before the page opened say nothing. */
export function createGainMessage() {
  let character = "",
    seen = 0,
    level = 0,
    won: readonly string[] = [],
    shown: { title: string; detail: string; until: number } | undefined;
  return {
    read(state: ProgressState | undefined, now = performance.now()) {
      if (!state) return undefined;
      const sequence = state.gain?.sequence ?? 0;
      const current = levelProgress(state.experience, LEVELS).level;
      const prize = state.prizes?.find((name) => !won.includes(name));
      if (state.characterId !== character) {
        character = state.characterId;
        shown = undefined;
      } else if (prize) {
        shown = {
          title: `You won ${nameText(prize)}`,
          detail: "Collect it at the drone console",
          until: now + SHOW_MS * 2,
        };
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
      won = state.prizes ?? [];
      level = current;
      return shown && now < shown.until ? shown : undefined;
    },
  };
}
