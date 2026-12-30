import {
  drawLinkText,
  drawLinkCard,
  layoutLinkText,
  linkTextHeight,
} from "./talk/link-text";
import { drawCrewName } from "./kit/display/stage";
import { drawStageShade } from "./kit/display/stage-shade";
import { textWidth } from "./kit/display/text";
import { drawMoney } from "./money";
import { drawSwatch } from "./kit/charts/frame";
import {
  CONTACTS,
  STORIES,
  STARTER_GEAR,
  firstPerk,
  type StarterOffer,
  type Biography,
  type BackgroundChoice,
} from "@sidereal/content/backgrounds";
import { CREDITS } from "@sidereal/content/currencies";
import { CHARACTER_CARRY_LIMIT_KG } from "@sidereal/content/inventory";
import { npcProfile } from "@sidereal/content/npcs";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import {
  drawButton,
  drawSeparator,
  drawText,
  nameText,
  type KitIcon,
} from "./kit/display";
import { createScrollArea } from "./kit/data/scroll-area";
import type { EntryLayout } from "./entry-layout";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

const icons: Record<string, KitIcon> = {
  dock: "crate",
  miner: "canister",
  medic: "medkit",
  mechanic: "wrench",
  soldier: "shield",
  smuggler: "compass",
  raider: "crosshair",
};
const cr = (value: number) => value.toLocaleString("en-US") + " cr";
type Story = (typeof STORIES)[number];
type Page = "stories" | "details" | "factions" | "perks" | "review";

/** The same story and faction choices on the entry stage and the private character sheet. */
function column(ui: CanvasUI, { x, y, w }: Rect, large = false) {
  const top = y,
    // A wide page has room for letters that are read at a glance.
    grown = (size: number) => (large ? Math.round(size * 1.14) : size);
  const row = (h: number, gap = 8) => {
    const r = { x, y, w, h };
    y += h + gap;
    return r;
  };
  const line = (label: string, value = "", size = 16, color = palette.text) => {
    size = grown(size);
    const r = row(size + 5);
    drawText(ui, label, x, r.y, { size, color, width: value ? w * 0.71 : w });
    if (value)
      drawText(ui, value, x + w, r.y, {
        align: "right",
        size,
        color: palette.blue,
        width: w * 0.43,
      });
  };
  /** The name of something and what it is, the second always in one line below the other. */
  const names = Math.min(130, w * 0.36);
  const fact = (label: string, value: string, size = 16) => {
    size = grown(size);
    const r = row(size + 8);
    drawText(ui, label, x, r.y, { size, color: palette.muted, width: names });
    drawText(ui, value, x + names, r.y, { size, width: w - names });
  };
  const words = (text: string, color = palette.text, size = 16) => {
    size = grown(size);
    const h = ui.wrap(text, w, size, "body").length * (size + 6);
    ui.paragraph(text, row(h), size, color);
  };
  const crewName = (name: string, size: number) =>
    drawCrewName(
      ui,
      name,
      row(textWidth(ui, nameText(name), size) > w ? 2 * size + 4 : size + 6),
      size,
      "left",
    );
  const rule = () => drawSeparator(ui, row(1, 14));
  function stories(selected: Story, choose: (s: Story) => void, h: number) {
    line("YOUR STORY", w >= 275 ? "FIRST PERK" : "", 16, palette.blue);
    for (const s of STORIES) {
      const r = row(h, large ? 6 : 8),
        active = s === selected,
        perk = firstPerk(s.perk).name;
      drawButton(ui, "story-" + s.id, nameText(s.name), r, () => choose(s), {
        selected: active,
        align: "start",
        icon: icons[s.id],
        part: "row",
        fontSize: grown(w >= 325 ? 16 : 14),
        description: s.name + " · " + perk,
      });
      if (w >= 275)
        drawText(ui, perk, x + w - 12, r.y + (h - 16) / 2, {
          size: grown(w >= 325 ? 15 : 14),
          align: "right",
          color: active ? palette.gold : palette.muted,
          width: w * 0.34,
        });
    }
  }
  function factions(selected: string, choose: (id: string) => void) {
    line("CHOOSE A FACTION", "", 17, palette.blue);
    for (const [id, name] of CONTACTS)
      drawButton(ui, "faction-" + id, name, row(48), () => choose(id), {
        selected: selected === id,
        icon: "flag",
        fontSize: 16,
      });
  }
  function perkLink(id: string, before: string, after = "") {
    const node = firstPerk(id);
    const text = layoutLinkText(
      ui,
      [before, { label: node.name, link: { kind: "skill", node } }, after],
      w - 8,
      15,
    );
    const r = row(linkTextHeight(text) + 5);
    drawLinkText(ui, "background", text, x + 4, r.y + 4);
    drawLinkCard(ui, "background", text.links);
  }
  /** The perk as a fact. Its card opens over it as everywhere in the game. */
  function perkFact(id: string) {
    const node = firstPerk(id),
      size = grown(16),
      text = layoutLinkText(
        ui,
        [{ label: node.name, link: { kind: "skill", node } }],
        w - names,
        size,
      ),
      r = row(size + 8);
    drawText(ui, "First perk", x, r.y, {
      ...{ size, color: palette.muted, width: names },
    });
    drawLinkText(ui, "background", text, x + names, r.y);
    drawLinkCard(ui, "background", text.links);
  }
  return {
    fact,
    grown,
    perkFact,
    perkLink,
    row,
    line,
    words,
    crewName,
    rule,
    stories,
    factions,
    height: () => y - top,
  };
}

export function createBackgroundDraft(ui: CanvasUI, changed: () => void) {
  const left = createScrollArea(ui, "story-list", { label: "Backgrounds" }),
    right = createScrollArea(ui, "story-info", { label: "Background details" });
  let page: Page = "stories",
    story = STORIES[0],
    faction = story.faction,
    perk = story.perk;
  let pirate = false;
  let reviewed: string | undefined;
  /** How tall the words on either side were last. */
  const tall = new Map<unknown, number>();
  /** The offer that can be reviewed now. */
  let ready: string | undefined;
  const single = () => ui.width < 1000 || ui.height < 600;
  const go = (next: Page) => {
    page = next;
    ui.focus = "";
    left.scrollTo({ y: 0 });
    right.scrollTo({ y: 0 });
    changed();
  };
  const forward = () => {
    if (!ready) return;
    reviewed = ready;
    go("review");
  };
  const choose = (s: Story) => {
    story = s;
    faction = s.faction;
    perk = s.perk;
    right.scrollTo({ y: 0 });
    changed();
  };
  const back = () => {
    if (page === "review" || page === "perks" || page === "factions")
      go("details");
    else if (single() && page === "details") go("stories");
    else return false;
    return true;
  };
  function arrange(l: EntryLayout) {
    if (ui.phone) return ui.phone.storySpace(ui, l, page === "details");
    // A wide page keeps the places of the first step.
    if (!single()) return;
    const m = Math.max(l.margin, 10),
      w = ui.width - m * 2;
    const top = ui.height < 600 ? l.brand.y + 56 : Math.max(78, l.brand.y + 66);
    const bottom = l.bar.y + l.bar.h - 8;
    l.bar = { x: m, y: bottom - 58, w, h: 58 };
    const area = { x: m, y: top, w, h: l.bar.y - top - 12 };
    {
      const preview = page === "details";
      const h = preview ? Math.floor(area.h * 0.43) : 0;
      l.free = { ...area, h };
      l.region = { x: 0, y: 0, w: ui.width, h: preview ? top + h : ui.height };
      l.left = l.right = { ...area, y: top + h, h: area.h - h };
    }
  }
  function draw(
    l: EntryLayout,
    name: string,
    offer: StarterOffer | undefined,
    busy: boolean,
    error: string,
    previous: () => void,
    submit: (choice: BackgroundChoice) => void,
    problem: (ui: CanvasUI, over: Rect, text: string, title: string) => void,
  ) {
    const small = single(),
      review = page === "review",
      picking = page === "factions" || page === "perks";
    const skill = firstPerk(perk);
    const heading = review
      ? "Review character"
      : page === "stories" && small
        ? "Choose your story"
        : story.name;
    // In a single column the preview starts above the details panel.
    // Reserve the same heading space on every page, including Review.
    const header = {
      ...{ x: l.bar.x, w: l.bar.w },
      y: l.brand.y,
      h: ui.phone ? 48 : l.free.y - l.brand.y - 12,
    };
    const panel = (
      full: Rect,
      scroll: typeof left,
      paint: (c: ReturnType<typeof column>, h: number) => void,
    ) => {
      const pad = small ? 10 : 0;
      if (small)
        drawStageShade(ui, full, ui.width < ui.height ? "foot" : "patch");
      scroll.draw(
        {
          x: full.x + pad,
          y: full.y + pad,
          w: full.w - pad * 2,
          h: full.h - pad * 2,
        },
        (view) => {
          const c = column(ui, { ...view, h: full.h }, !small);
          paint(c, full.h - pad * 2);
          if (!small && tall.get(scroll) !== c.height()) {
            tall.set(scroll, c.height());
            ui.invalidate();
          }
          return c.height();
        },
      );
    };
    function details(c: ReturnType<typeof column>) {
      if (!small || review) c.line(nameText(story.name), "", 24);
      c.words(story.story);
      c.rule();
      c.line("WHERE YOU START", "", 14, palette.blue);
      const aboard = offer?.starterShip
        ? "Aboard " + nameText(offer.starterShip)
        : "Aboard your ship";
      const seller =
        offer?.place === "keystone" && npcProfile("keystone.general");
      c.words(
        !offer
          ? "Loading your start…"
          : pirate
            ? offer.pirateOffer
              ? aboard +
                ` by ${nameText("Nelcynda")}. Follow the pad lights and take a message at the fuel counter. Stop for a free Watch check at your first guarded port.`
              : "Pirate start unavailable. Choose the ordinary start to keep this story."
            : offer.place === "later"
              ? "Your ship is assigned later."
              : offer.place === "keystone"
                ? aboard +
                  ` near ${nameText("Keystone")}. Dock and follow the line to ${seller ? nameText(seller.name) : "your first job"}.`
                : aboard + ", in open space.",
      );
      if (!review && offer) {
        if (offer.pirateOffer || pirate)
          drawButton(
            ui,
            "change-start",
            pirate ? "Use ordinary start" : "Start at pirate port",
            c.row(44),
            () => {
              pirate = !pirate;
              changed();
            },
            { disabled: busy, icon: "compass" },
          );
        else if (story.id === "smuggler" || story.id === "raider")
          c.words(
            `The pirate port takes no new ships at the moment. This story starts ${offer.place === "keystone" ? "near " + nameText("Keystone") : "like every other"}.`,
            palette.muted,
            15,
          );
      }
      for (const [id, label, value, open] of [
        [
          "factions",
          "Standing",
          CONTACTS.get(faction) + "  +" + (offer?.standing ?? 0),
          "Change faction",
        ],
        ["perks", "First perk", skill.name, "Change perk"],
      ] as const) {
        if (review) {
          if (id === "perks") c.perkFact(perk);
          else c.fact(label, value);
          continue;
        }
        const r = c.row(48);
        const inline = r.w >= 400;
        if (inline) {
          drawText(ui, label, r.x, r.y + 15, {
            ...{ size: c.grown(15), color: palette.muted },
          });
          drawText(ui, value, r.x + 92, r.y + 14, {
            ...{ size: c.grown(16), width: r.w - 244 },
          });
        }
        drawButton(
          ui,
          "change-" + id,
          inline ? open : r.w < 310 ? value : label + "  ·  " + value,
          inline ? { x: r.x + r.w - 144, y: r.y + 4, w: 144, h: 40 } : r,
          () => go(id),
          { trailingIcon: inline ? undefined : "chevron-right", fontSize: 16 },
        );
      }
      c.words(skill.text);
      c.words(
        "Carry limit " +
          (CHARACTER_CARRY_LIMIT_KG + (skill.effect?.carryKg ?? 0)) +
          " kg  ·  Uses your first point. Reset for free in Skills.",
        palette.muted,
        15,
      );
      c.words(STORIES.find((s) => s.perk === perk)!.risk, palette.gold, 15);
    }
    function gear(c: ReturnType<typeof column>) {
      if (!offer) return;
      c.rule();
      c.line("WHAT YOU START WITH", "", 15, palette.blue);
      const size = c.grown(16);
      STARTER_GEAR.forEach(({ label }, i) => {
        const r = c.row(size + 6);
        drawText(ui, label, r.x, r.y, { size, width: r.w - 90 });
        drawText(ui, cr(offer.prices[i]), r.x + r.w, r.y, {
          ...{ size, color: palette.muted, align: "right" },
        });
      });
      const worth = c.row(size + 6);
      drawText(ui, "Together", worth.x, worth.y, {
        ...{ size, color: palette.muted },
      });
      drawText(
        ui,
        cr(offer.prices.reduce((a, b) => a + b, 0)),
        worth.x + worth.w,
        worth.y,
        { size, align: "right" },
      );
      c.rule();
      const big = c.grown(24),
        r = c.row(big + 8);
      drawText(ui, "Cash", r.x, r.y + (big - size) / 2, { size });
      drawMoney(ui, CREDITS, offer.credits, r.x + r.w, r.y, {
        ...{ size: big, align: "right", color: palette.gold },
      });
    }
    if (!small || page === "stories")
      panel(l.left, left, (c, h) => {
        if (review) {
          c.crewName(name, c.grown(30));
          gear(c);
          return;
        }
        c.stories(
          story,
          choose,
          Math.min(56, Math.max(48, Math.floor((h - 115) / 7) - 8)),
        );
        c.row(0, 4);
        c.words(
          "Each story suggests a faction, a perk and colours. You can change all three.",
          palette.muted,
        );
      });
    if (!small || page !== "stories")
      panel(l.right, right, (c) => {
        if (page === "factions") {
          c.factions(faction, (id) => {
            faction = id;
            go("details");
          });
          c.words(
            "Only this faction starts with goodwill towards you. All others start at zero.",
          );
        } else if (page === "perks") {
          c.line("FIRST PERK  ·  ONE POINT", "", 17, palette.blue);
          for (const s of STORIES) {
            const node = firstPerk(s.perk);
            drawButton(
              ui,
              "perk-" + s.perk,
              node.name + (s === story ? "  ·  Suggested" : ""),
              c.row(48),
              () => {
                perk = s.perk;
                go("details");
              },
              { selected: perk === s.perk, icon: icons[s.id], fontSize: 16 },
            );
            c.words(node.text, palette.muted, 15);
          }
        } else {
          if (small && review) c.crewName(name, 26);
          details(c);
          if (review === small) gear(c);
        }
      });
    const selected = pirate ? offer?.pirateOffer : offer?.offer;
    // A wide page has the steps of all pages there, see `entry.ts`.
    if (small) {
      drawText(ui, heading, header.x + 4, header.y + header.h / 2 - 12, {
        size: 21,
        width: header.w * 0.76,
      });
      drawText(
        ui,
        review ? "3 / 3" : "2 / 3",
        header.x + header.w - 4,
        header.y + header.h / 2 - 9,
        { align: "right", size: 16, color: palette.blue },
      );
    }
    // Only what stands in the way, beside the button that it stops.
    const issue =
      error ||
      (!selected && pirate
        ? "The pirate start is not available now. Choose the ordinary start."
        : selected && review && reviewed !== selected
          ? "The start has changed. Go back to your story once."
          : "");
    const bar = l.bar;
    ready = busy ? undefined : selected;
    const bw = Math.min(bar.w * 0.32, 112),
      fw = Math.min(bar.w - bw - 12, 260),
      note = Math.min(440, bar.w);
    drawButton(
      ui,
      "entry-back",
      "Back",
      { ...bar, x: bar.x - (small ? 0 : 14), w: bw },
      previous,
      {
        ...{ disabled: busy, icon: "chevron-left" },
        ...{ bare: true, variant: "ghost", fontSize: 17, align: "start" },
      },
    );
    problem(
      ui,
      { ...bar, x: bar.x + bar.w - note, w: note },
      issue,
      error ? "Character not created" : "Check your start",
    );
    if (!picking) {
      const preview = small && page === "stories";
      drawButton(
        ui,
        review ? "confirm-character" : "background-next",
        review
          ? "Create character"
          : preview
            ? ui.phone
              ? "Preview"
              : "Preview " + story.name
            : "Review character",
        { ...bar, x: bar.x + bar.w - fw, w: fw },
        () => {
          if (preview) go("details");
          else if (!review) forward();
          else if (reviewed)
            submit({ story: story.id, faction, perk, offer: reviewed });
        },
        {
          variant: "primary",
          pending: busy,
          disabled:
            busy ||
            (!preview && (!selected || (review && selected !== reviewed))),
          reason:
            !preview && !selected && !pirate ? "Waiting for your start" : "",
          fontSize: 17,
        },
      );
    }
  }
  return {
    draw,
    arrange,
    back,
    forward,
    /** Out of the review and its lists, with all choices kept. */
    toStory() {
      if (page !== "stories") page = "details";
    },
    /** The review can be opened. */
    get ready() {
      return !!ready;
    },
    get reviewing() {
      return page === "review";
    },
    /** The shade behind the words of a wide page, no taller than the words. */
    shade(l: EntryLayout) {
      if (single()) return;
      for (const [r, side] of [
        [l.left, left],
        [l.right, right],
      ] as const)
        drawStageShade(
          ui,
          { ...r, h: Math.min(r.h, tall.get(side) ?? r.h) },
          "patch",
        );
    },
    showStage: () => !single() || page === "details",
    look: (look: CrewAppearance) => ({
      suit: story.suit,
      accent: story.accent,
      ...look,
    }),
  };
}

export type SheetBiography = Biography & {
  characterId: string;
  save: (choice: Biography) => Promise<void>;
};
export function createStorySheet(ui: CanvasUI, reset: () => void) {
  let characterId = "",
    story = STORIES[0],
    faction = story.faction,
    step: "read" | "pick" | "confirm" | "contact" = "read";
  let saving = false,
    error = "";
  function show(next: typeof step) {
    step = next;
    error = "";
    reset();
    ui.invalidate();
  }
  return (r: Rect, bio: SheetBiography) => {
    if (characterId !== bio.characterId) {
      characterId = bio.characterId;
      story = STORIES[0];
      faction = story.faction;
      step = "read";
      error = "";
      saving = false;
    }
    const c = column(ui, r),
      saved = STORIES.find((s) => s.id === bio.story);
    const button = (id: string, label: string, run: () => void) =>
      drawButton(ui, "bio-" + id, label, c.row(48), run, {
        disabled: saving,
        fontSize: 16,
      });
    if (saved) {
      c.line(nameText(saved.name), "", 20);
      c.words(saved.story);
      c.words("Contact  ·  " + CONTACTS.get(bio.faction), palette.blue);
    } else if (step === "read") {
      button("open", "Choose your background", () => show("pick"));
    } else if (step === "pick") {
      c.stories(
        story,
        (s) => {
          story = s;
          faction = s.faction;
          show("confirm");
        },
        48,
      );
      button("later", "Later", () => show("read"));
    } else if (step === "contact") {
      c.factions(faction, (id) => {
        faction = id;
        show("confirm");
      });
      button("back", "Back", () => show("confirm"));
    } else {
      c.line(nameText(story.name), "", 20);
      c.words(story.story);
      button("contact", "Contact  ·  " + CONTACTS.get(faction), () =>
        show("contact"),
      );
      const swatches = c.row(24);
      drawText(ui, "Suggested colours", r.x, swatches.y, {
        size: 16,
        color: palette.muted,
      });
      [story.suit, story.accent].forEach((color, i) =>
        drawSwatch(
          ui,
          { color, swatch: "box" },
          r.x + 160 + i * 25,
          swatches.y + 10,
        ),
      );
      c.words(
        "Only your story and contact are saved. Your look, location, equipment, credits, skills and standing stay the same. This choice is permanent.",
        palette.gold,
        15,
      );
      c.perkLink(story.perk, "For ", ", spend a point or reset in Skills.");
      if (error) c.words(error, palette.red);
      button("save", "Save background", () => {
        saving = true;
        void bio
          .save({ story: story.id, faction })
          .catch(() => {
            error = "Could not save your background. Please try again.";
          })
          .finally(() => {
            saving = false;
            ui.invalidate();
          });
      });
      button("back", "Back", () => show("pick"));
      button("later", "Later", () => show("read"));
    }
    return c.height();
  };
}
