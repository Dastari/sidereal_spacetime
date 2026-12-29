import {
  drawLinkText,
  drawLinkCard,
  layoutLinkText,
  linkTextHeight,
} from "./talk/link-text";
import { drawCrewName } from "./kit/display/stage";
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
const cr = (value: number) => value.toLocaleString("en-US") + " CR";
type Story = (typeof STORIES)[number];
type Page = "stories" | "details" | "factions" | "perks" | "review";

/** The same story and faction choices on the entry stage and the private character sheet. */
function column(ui: CanvasUI, { x, y, w }: Rect) {
  const top = y;
  const row = (h: number, gap = 8) => {
    const r = { x, y, w, h };
    y += h + gap;
    return r;
  };
  const line = (label: string, value = "", size = 16, color = palette.text) => {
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
  const words = (text: string, color = palette.text, size = 16) => {
    const h = ui.wrap(text, w, size, "body").length * (size + 6);
    ui.paragraph(text, row(h), size, color);
  };
  const crewName = (name: string, size: number) =>
    drawCrewName(ui, name, row(2 * size + 4), size, "left");
  const rule = () => drawSeparator(ui, row(1, 14));
  function stories(selected: Story, choose: (s: Story) => void, h: number) {
    line("YOUR STORY", w >= 275 ? "FIRST PERK" : "", 16, palette.blue);
    for (const s of STORIES) {
      const r = row(h),
        active = s === selected,
        perk = firstPerk(s.perk).name;
      drawButton(ui, "story-" + s.id, nameText(s.name), r, () => choose(s), {
        selected: active,
        align: "start",
        icon: icons[s.id],
        fontSize: w >= 325 ? 16 : 14,
        description: s.name + " · " + perk,
      });
      if (w >= 275)
        drawText(ui, perk, x + w - 12, r.y + (h - 16) / 2, {
          size: w >= 325 ? 16 : 14,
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
  return {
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
  const single = () => ui.width < 1000 || ui.height < 600;
  const go = (next: Page) => {
    page = next;
    ui.focus = "";
    left.scrollTo({ y: 0 });
    right.scrollTo({ y: 0 });
    changed();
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
    const m = Math.max(l.margin, 10),
      w = ui.width - m * 2;
    const top = ui.height < 600 ? l.brand.y + 56 : Math.max(78, l.brand.y + 66);
    const bottom = l.bar.y + l.bar.h - 8;
    l.bar = { x: m, y: bottom - 58, w, h: 58 };
    const area = { x: m, y: top, w, h: l.bar.y - top - 12 };
    if (single()) {
      const preview = page === "details";
      const h = preview ? Math.floor(area.h * 0.43) : 0;
      l.free = { ...area, h };
      l.region = { x: 0, y: 0, w: ui.width, h: preview ? top + h : ui.height };
      l.left = l.right = { ...area, y: top + h, h: area.h - h };
    } else {
      const a = Math.floor(w * 0.267),
        b = Math.floor(w * 0.377);
      l.left = { ...area, w: a };
      l.right = { ...area, x: m + w - b, w: b };
      l.free = { ...area, x: m + a, w: w - a - b };
      l.region = { x: 0, y: 0, w: ui.width, h: ui.height };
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
      ...l.bar,
      y: l.brand.y,
      h: ui.phone ? 48 : l.free.y - l.brand.y - 12,
    };
    ui.panel(header, true);
    drawText(
      ui,
      small ? heading : "NEW CHARACTER",
      header.x + 16,
      header.y + header.h / 2 - 12,
      { size: small ? 21 : 24, width: header.w * (small ? 0.76 : 0.35) },
    );
    if (small)
      drawText(
        ui,
        review ? "3 / 3" : "2 / 3",
        header.x + header.w - 16,
        header.y + header.h / 2 - 9,
        { align: "right", size: 16, color: palette.blue },
      );
    else
      ["01   NAME & LOOK", "02   YOUR STORY", "03   REVIEW"].forEach(
        (label, i) =>
          drawText(
            ui,
            label,
            header.x + header.w - (2 - i) * Math.min(242, header.w * 0.19) - 40,
            header.y + header.h / 2 - 10,
            {
              align: "right",
              size: 19,
              color: i === (review ? 2 : 1) ? palette.blue : palette.muted,
            },
          ),
      );
    const panel = (
      r: Rect,
      scroll: typeof left,
      paint: (c: ReturnType<typeof column>, h: number) => void,
    ) => {
      ui.panel(r, true);
      const pad = ui.phone ? 10 : r.w > 400 ? 20 : 12;
      scroll.draw(
        { x: r.x + pad, y: r.y + pad, w: r.w - pad * 2, h: r.h - pad * 2 },
        (view) => {
          const c = column(ui, { ...view, h: r.h });
          paint(c, r.h - pad * 2);
          return c.height();
        },
      );
    };
    function details(c: ReturnType<typeof column>) {
      if (!small || review) c.line(nameText(story.name), "", 22);
      c.words(story.story);
      c.rule();
      c.line("WAKE UP", "", 14, palette.blue);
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
          if (id === "perks") c.perkLink(perk, "First perk  ·  ");
          else c.words(label + "  ·  " + value, palette.blue);
          continue;
        }
        const r = c.row(48);
        const inline = r.w >= 400;
        if (inline) {
          drawText(ui, label, r.x, r.y + 15, { size: 15, color: palette.blue });
          drawText(ui, value, r.x + 88, r.y + 13, {
            size: 18,
            width: r.w - 248,
          });
        }
        drawButton(
          ui,
          "change-" + id,
          inline ? open : r.w < 310 ? value : label + "  ·  " + value,
          inline ? { ...r, x: r.x + r.w - 152, w: 152 } : r,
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
      c.line(
        "STARTING GEAR",
        cr(offer.prices.reduce((a, b) => a + b, 0)),
        16,
        palette.blue,
      );
      STARTER_GEAR.forEach(({ label }, i) =>
        c.line(label, cr(offer.prices[i]), 15),
      );
      c.rule();
      c.line("Cash", cr(offer.credits), 18, palette.gold);
    }
    if (!small || page === "stories")
      panel(l.left, left, (c, h) => {
        if (review) {
          c.crewName(name, 20);
          gear(c);
          return;
        }
        c.stories(
          story,
          choose,
          Math.min(68, Math.max(48, Math.floor((h - 115) / 7) - 8)),
        );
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
          if (small && review) c.crewName(name, 18);
          details(c);
          if (review === small) gear(c);
        }
      });
    const selected = pirate ? offer?.pirateOffer : offer?.offer;
    const issue =
      error ||
      (!selected && pirate
        ? "Pirate start unavailable. Choose another start."
        : !selected
          ? "Waiting for starting conditions…"
          : review && reviewed !== selected
            ? "Start changed. Go back to review."
            : "");
    const bar = l.bar;
    const bw = Math.min(bar.w * 0.32, 200),
      fw = Math.min(bar.w - bw - 12, 260);
    if (issue) {
      const r = { ...bar, y: bar.y - 58, h: 56 };
      ui.panel(r, true);
      ui.paragraph(
        issue,
        { x: r.x + 10, y: r.y + 6, w: r.w - 20, h: 48 },
        15,
        palette.red,
      );
    }
    drawButton(ui, "entry-back", "Back", { ...bar, w: bw }, previous, {
      disabled: busy,
      icon: "chevron-left",
    });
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
          else if (!review) {
            reviewed = selected;
            go("review");
          } else if (reviewed)
            submit({ story: story.id, faction, perk, offer: reviewed });
        },
        {
          variant: "primary",
          pending: busy,
          disabled:
            busy ||
            (!preview && (!selected || (review && selected !== reviewed))),
          fontSize: 17,
        },
      );
    }
  }
  return {
    draw,
    arrange,
    back,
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
