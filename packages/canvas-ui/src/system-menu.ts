import { drawAudioMenu, type AudioMix } from "./audio-menu";
import { createControlsMenu } from "./controls-menu";
import { createEntryEditor } from "./entry-editor";
import { drawGraphicsMenu } from "./graphics-menu";
import { drawSegmented, drawSwitch } from "./kit/choices/toggles";
import { drawSlider, sliderHeight } from "./kit/choices/sliders";
import { drawFactList } from "./kit/data/facts";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawButton,
  drawIcon,
  iconPainter,
  drawSectionHeading,
  drawSeparator,
  drawText,
  type InputHint,
  type KitIcon,
} from "./kit/display";
import { drawSettingRow } from "./kit/forms/settings";
import { drawVerticalTabs, type NavItem } from "./kit/overlays/tabs";
import type { PlayerControls } from "./input/controls";
import type { Rect } from "./layout";
import { drawShipRearm, rearmHeight } from "./ship-rearm";
import { palette, type CanvasUI } from "./toolkit";
import { createSelect } from "./kit/choices/select";
import { createWindowManager } from "./window-manager";

export const MENU_TABS = [
  "Controls",
  "Display",
  "Graphics",
  "Audio",
  "Vessel",
  "Crew",
  "Account",
] as const;
export type MenuTab = (typeof MENU_TABS)[number];
const tabIcons: Record<MenuTab, KitIcon> = {
  Controls: "keyboard",
  Display: "eye",
  Graphics: "sliders",
  Audio: "volume",
  Vessel: "ship",
  Crew: "user",
  Account: "key",
};
const serviceIcons: Readonly<Record<string, KitIcon>> = {
  "ship-systems": "gauge",
  "ship-rights": "users",
  "inventory-operations": "backpack",
  cargo: "crate",
  quests: "task-list",
  wallet: "wallet",
  "component-control": "gear",
  "build-line": "split",
  atmosphere: "life-support",
  "eva-links": "dock",
  "own-station": "home",
  "eva-suit": "suit",
  training: "crosshair",
};

type Row = Pick<Rect, "x" | "y" | "w">;
export interface MenuCommand {
  readonly id: string;
  readonly label: string;
  readonly icon: KitIcon;
  readonly hint: InputHint;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly run: () => void;
}
export interface SystemMenuProps {
  readonly close: () => void;
  readonly sound?: () => void;
  /** Windows and modes, each also reached by its key. */
  readonly commands: readonly MenuCommand[];
  readonly resetCamera: () => void;
  readonly controls: PlayerControls;
  readonly display: {
    readonly reducedMotion: boolean;
    readonly motion: (reduced: boolean) => void;
    readonly reducedFlash: boolean;
    readonly flash: (reduced: boolean) => void;
    readonly effectAmount?: number;
    readonly setEffectAmount?: (amount: number) => void;
    /** Windows in the colours of their ship or station, and without frames. */
    readonly looks?: boolean;
    readonly setLooks?: (on: boolean) => void;
    readonly chatter?: boolean;
    readonly setChatter?: (on: boolean) => void;
    readonly ideas?: boolean;
    readonly setIdeas?: (on: boolean) => void;
    readonly vistas: readonly { id: string; name: string }[];
    readonly vista: string;
    readonly setVista: (id: string) => void;
    readonly scale: number;
    readonly setScale: (scale: number) => void;
    /** Every component of the interface, for developers. */
    readonly openKit?: () => void;
  };
  readonly graphics: Parameters<typeof drawGraphicsMenu> extends [
    unknown,
    unknown,
    ...infer Rest,
  ]
    ? Rest
    : never;
  readonly audio?: {
    readonly mix?: AudioMix;
    readonly set?: (patch: Partial<AudioMix>) => void;
  };
  readonly vessel: {
    readonly services: readonly { id: string; label: string }[];
    readonly open?: (id: string) => void;
    readonly rearm?: Parameters<typeof drawShipRearm>[2];
    readonly sendRearm?: Parameters<typeof drawShipRearm>[3];
    readonly name: string;
    /** Aboard a station: there is no vessel here to name. */
    readonly visiting?: boolean;
    readonly draft: string;
    readonly setDraft: (value: string) => void;
    readonly rename: () => void;
    readonly renameDisabled?: boolean;
    readonly pending: boolean;
    readonly facts: readonly { label: string; value?: string }[];
  };
  readonly crew: {
    readonly look: Parameters<ReturnType<typeof createEntryEditor>["draw"]>[1];
    readonly change: Parameters<
      ReturnType<typeof createEntryEditor>["draw"]
    >[2];
    readonly disabled?: boolean;
  };
  readonly account: {
    readonly name: string;
    readonly kind: string;
    readonly note: string;
    readonly transfer?: () => void;
    readonly transferShown: boolean;
    /** Back to the list of characters. */
    readonly changeCharacter?: () => void;
    readonly signOut?: () => void;
  };
}

const WINDOW = { w: 880, h: 660 };
const ID = "system-menu";

/** The game menu: one movable window, a page list and scrolling pages. */
export function createSystemMenu(ui: CanvasUI) {
  let tab: MenuTab = "Controls";
  const manager = createWindowManager(ui);
  const keys = createControlsMenu(ui);
  const vista = createSelect(ui, "vista");
  const pages = createScrollArea(ui, "menu-page", { label: "menu page" });
  const list = createScrollArea(ui, "menu-list", { label: "menu tabs" });
  const editor = createEntryEditor(ui, () => ui.invalidate(), {
    tabs: ["body", "face", "hair"],
    custom: false,
  });
  let home: Rect | undefined;

  const select = (next: MenuTab, props: SystemMenuProps) => {
    if (next === tab) return;
    props.sound?.();
    tab = next;
    pages.scrollTo({ y: 0 });
    ui.invalidate();
  };
  const heading = (r: Row, title: string, trailing?: string) =>
    drawSectionHeading(ui, { ...r, h: 18 }, title, { trailing }) + 12;

  const controls = (r: Row, p: SystemMenuProps) => {
    let y = r.y + heading(r, "Open");
    const columns = r.w >= 480 ? 3 : 2;
    const gap = 8,
      h = ui.phone ? 48 : 40;
    const w = (r.w - gap * (columns - 1)) / columns;
    const commands: readonly MenuCommand[] = [
      ...p.commands,
      {
        id: "camera",
        label: "Reset camera",
        icon: "camera",
        hint: "",
        run: p.resetCamera,
      },
    ];
    commands.forEach((command, i) =>
      drawButton(
        ui,
        command.id,
        command.label,
        {
          x: r.x + (i % columns) * (w + gap),
          y: y + Math.floor(i / columns) * (h + gap),
          w,
          h,
        },
        command.run,
        {
          icon: w >= 170 ? command.icon : undefined,
          hint: command.hint || undefined,
          align: "start",
          fontSize: 15,
          selected: command.selected,
          disabled: command.disabled,
        },
      ),
    );
    y += Math.ceil(commands.length / columns) * (h + gap) + 14;
    return y + keys({ ...r, y }, p.controls) - r.y;
  };

  const display = (r: Row, p: SystemMenuProps) => {
    const d = p.display;
    let y = r.y + heading(r, "Interface");
    if (ui.phone) y += ui.phone.sizeSetting(ui, { ...r, y }, d.setScale);
    else
      y += drawSettingRow(
        ui,
        "scale",
        { ...r, y },
        {
          label: "Interface size",
          controlWidth: 272,
          control: (box) =>
            drawSegmented(ui, "scale", box, {
              label: "Interface size",
              options: ["0.75", "1", "1.25", "1.5"].map((value) => ({
                value,
                label: Number(value) * 100 + "%",
              })),
              value: String(d.scale),
              change: (value) => d.setScale(Number(value)),
            }),
        },
      );
    const opacity = {
      label: "Panel opacity",
      value: ui.opacity * 100,
      min: 30,
      max: 100,
      step: 1,
      format: (v: number) => Math.round(v) + "%",
      change: (v: number) => {
        ui.opacity = v / 100;
        ui.invalidate();
      },
    };
    if (d.setLooks) {
      y += 10;
      y += drawSwitch(
        ui,
        "window-looks",
        { x: r.x - 8, y, w: r.w + 16, h: 44 },
        {
          label: "Window colours",
          description:
            "Ships and stations show the colours of their faction. Off: one framed look for all.",
          on: !!d.looks,
          change: d.setLooks,
        },
      );
    }
    y += 14;
    drawSlider(
      ui,
      "opacity",
      { ...r, y, h: sliderHeight(ui, opacity) },
      opacity,
    );
    y += sliderHeight(ui, opacity) + 12;
    y += drawSwitch(
      ui,
      "motion",
      // Its text lines up with the other rows; the wash reaches past them.
      { x: r.x - 8, y, w: r.w + 16, h: 44 },
      {
        label: "Reduced motion",
        description: "Stops movement in the interface.",
        on: d.reducedMotion,
        change: d.motion,
      },
    );
    y += drawSwitch(
      ui,
      "flash",
      { x: r.x - 8, y, w: r.w + 16, h: 44 },
      {
        label: "Fewer flashes and shaking",
        description:
          "Lights stay on instead of flashing, and the picture does not tear or sway.",
        on: d.reducedFlash,
        change: d.flash,
      },
    );
    if (d.setEffectAmount) {
      const effects = {
        label: "Screen effects",
        value: Math.round((d.effectAmount ?? 1) * 100),
        min: 0,
        max: 100,
        step: 5,
        format: (v: number) => (v ? Math.round(v) + "%" : "Off"),
        change: (v: number) => d.setEffectAmount!(v / 100),
      };
      y += 10;
      drawSlider(
        ui,
        "screen-effects",
        { ...r, y, h: sliderHeight(ui, effects) },
        effects,
      );
      y += sliderHeight(ui, effects);
    }
    y += 22;
    y += heading({ ...r, y }, "World");
    if (d.setChatter)
      y += drawSwitch(
        ui,
        "chatter",
        { x: r.x - 8, y, w: r.w + 16, h: 44 },
        {
          label: "Station chatter",
          description: "Short remarks from the people on stations.",
          on: d.chatter ?? true,
          change: d.setChatter,
        },
      );
    if (d.setIdeas)
      y += drawSwitch(
        ui,
        "ideas",
        { x: r.x - 8, y, w: r.w + 16, h: 44 },
        {
          label: "Ideas and goals",
          description: "What to do or to save for next, without a quest.",
          on: d.ideas ?? true,
          change: d.setIdeas,
        },
      );
    y += drawSettingRow(
      ui,
      "vista",
      { ...r, y },
      {
        label: "Space vista",
        description: "The background sky.",
        controlWidth: 240,
        control: (box) =>
          vista.draw(box, {
            label: "Space vista",
            options: d.vistas.map((v) => ({ value: v.id, label: v.name })),
            value:
              (d.vistas.find((v) => v.id === d.vista) ?? d.vistas[0])?.id ??
              null,
            change: d.setVista,
          }),
      },
    );
    const { openKit } = d;
    if (openKit && !ui.phone)
      y += drawSettingRow(
        ui,
        "kit",
        { ...r, y },
        {
          label: "Interface kit",
          description: "Every component, with example data.",
          controlWidth: 140,
          control: (box) =>
            drawButton(ui, "interface-kit", "Open", box, openKit),
        },
      );
    return y - r.y;
  };

  const vessel = (r: Row, p: SystemMenuProps, height: number) => {
    const v = p.vessel;
    let y = r.y + heading(r, "Ship services");
    if (!v.services.length) {
      drawText(
        ui,
        v.visiting
          ? "Board your ship to use its services."
          : "None available on this vessel.",
        r.x,
        y,
        {
          size: 14,
          color: palette.muted,
          width: r.w,
        },
      );
      y += 28;
    }
    // All services stay in view, also on a short landscape phone.
    const room = height - (y - r.y);
    const count = v.services.length;
    const columns = r.w >= 400 || (r.w >= 290 && count * 34 > room) ? 2 : 1;
    const rows = Math.max(1, Math.ceil(count / columns));
    const gap = ui.phone ? 8 : 6;
    const h = ui.phone
      ? 48
      : count
        ? Math.max(28, Math.min(42, room / rows - gap))
        : 0;
    const w = (r.w - gap * (columns - 1)) / columns;
    v.services.forEach(({ id, label }, i) => {
      const outside = label.endsWith("↗");
      drawButton(
        ui,
        "service-" + id,
        outside ? label.slice(0, -1).trimEnd() : label,
        {
          x: r.x + (i % columns) * (w + gap),
          y: y + Math.floor(i / columns) * (h + gap),
          w,
          h,
        },
        () => v.open?.(id),
        {
          icon:
            serviceIcons[id] ?? (id.startsWith("shop:") ? "store" : "settings"),
          trailingIcon: outside ? "external-link" : undefined,
          align: "start",
          fontSize: Math.min(15, h * 0.5),
          disabled: !v.open,
        },
      );
    });
    y += rows * (h + gap) + 10;
    if (v.rearm) {
      const h = rearmHeight(r.w, !!v.rearm.stationId);
      drawShipRearm(ui, { ...r, y, h }, v.rearm, v.sendRearm);
      y += h + 20;
    }
    // Aboard a station there is no vessel to name.
    if (v.visiting) return y - r.y;
    y += heading({ ...r, y }, "Vessel");
    const beside = r.w >= 380;
    const save = beside ? 130 : r.w;
    ui.input(
      "ship-name",
      "Vessel name",
      v.draft,
      { x: r.x, y, w: beside ? r.w - save - 8 : r.w, h: ui.phone ? 48 : 40 },
      v.setDraft,
      48,
    );
    if (!beside) y += ui.phone ? 56 : 48;
    drawButton(
      ui,
      "rename",
      "Save name",
      { x: r.x + r.w - save, y, w: save, h: ui.phone ? 48 : 40 },
      v.rename,
      {
        variant: "primary",
        pending: v.pending,
        disabled: v.renameDisabled,
      },
    );
    y += 58;
    return y + drawFactList(ui, { ...r, y, h: 0 }, v.facts, { size: 15 }) - r.y;
  };

  const account = (r: Row, p: SystemMenuProps) => {
    const a = p.account;
    let y = r.y + heading(r, "Account");
    drawText(ui, a.name || "Account", r.x, y, { size: 24, width: r.w });
    drawText(ui, a.kind, r.x, y + 31, {
      size: 14,
      color: palette.blue,
      width: r.w,
    });
    y += 60;
    if (a.note) {
      const lines = ui.wrap(a.note, r.w, 14, "body");
      ui.paragraph(a.note, { ...r, y, h: lines.length * 20 }, 14);
      y += lines.length * 20 + 14;
    }
    drawSeparator(ui, { ...r, y, h: 1 });
    y += 18;
    const w = Math.min(r.w, 280);
    if (a.changeCharacter) {
      drawButton(
        ui,
        "change-character",
        "Change character",
        { x: r.x, y, w, h: ui.phone ? 48 : 42 },
        a.changeCharacter,
        { icon: "user", align: "start" },
      );
      y += ui.phone ? 56 : 50;
    }
    if (a.transferShown) {
      drawButton(
        ui,
        "account-transfer",
        "Character transfer",
        { x: r.x, y, w, h: ui.phone ? 48 : 42 },
        () => a.transfer?.(),
        { icon: "arrow-left-right", align: "start", disabled: !a.transfer },
      );
      y += ui.phone ? 56 : 50;
    }
    drawButton(
      ui,
      "sign-out",
      "Sign out",
      { x: r.x, y, w, h: ui.phone ? 48 : 42 },
      () => a.signOut?.(),
      { icon: "sign-out", align: "start", disabled: !a.signOut },
    );
    return y + (ui.phone ? 48 : 42) - r.y;
  };

  /** On a phone held upright the pages sit under two rows of icons. */
  const drawTabGrid = (r: Rect, p: SystemMenuProps) => {
    const columns = 4;
    const gap = 5;
    const w = (r.w - gap * (columns - 1)) / columns;
    const h = (r.h - gap) / 2;
    MENU_TABS.forEach((name, i) =>
      drawButton(
        ui,
        "tab-" + name,
        name,
        {
          x: r.x + (i % columns) * (w + gap),
          y: r.y + Math.floor(i / columns) * (h + gap),
          w,
          h,
        },
        () => select(name, p),
        {
          selected: name === tab,
          fontSize: 14,
          a11y: { role: "tab" },
        },
      ),
    );
  };

  const drawPage = (p: SystemMenuProps, page: Rect) => {
    if (tab === "Crew") {
      const inner = { ...page, x: page.x + 8, w: page.w - 16 };
      editor.draw(inner, p.crew.look, p.crew.change, {
        disabled: p.crew.disabled,
        compact: page.h < 320,
      });
      return;
    }
    pages.draw(page, ({ x, y, w, viewport: seen }) => {
      const r = { x: x + 8, y, w: w - 16 };
      if (tab === "Controls") return controls(r, p);
      if (tab === "Display") return display(r, p);
      if (tab === "Graphics") return drawGraphicsMenu(ui, r, ...p.graphics);
      if (tab === "Audio")
        return (
          heading(r, "Audio") +
          drawAudioMenu(ui, { ...r, y: y + 30 }, p.audio?.mix, p.audio?.set)
        );
      if (tab === "Vessel") return vessel(r, p, seen.h);
      return account(r, p);
    });
  };
  const draw = (p: SystemMenuProps) => {
    if (ui.phone)
      return ui.phone.menu(
        ui,
        p,
        tabIcons,
        (next) => {
          select(next, p);
          pages.scrollTo({ y: 0 });
        },
        (page) => drawPage(p, page),
      );
    const centred = {
      x: Math.max(8, (ui.width - WINDOW.w) / 2),
      y: Math.max(8, (ui.height - WINDOW.h) / 2),
      ...WINDOW,
    };
    const place = manager.desktop.place(ID);
    if (!manager.isOpen(ID)) manager.open(ID, centred);
    // Follow the viewport until the player moves or resizes the window.
    else if (
      place &&
      home &&
      place.free.x === home.x &&
      place.free.y === home.y &&
      place.free.w === home.w &&
      place.free.h === home.h
    )
      place.free = centred;
    home = centred;
    manager.draw([
      {
        id: ID,
        middle: true,
        title: "System menu",
        rect: centred,
        icon: iconPainter("settings"),
        minimumWidth: 340,
        minimumHeight: 320,
        minimizable: false,
        onClose: p.close,
        draw: ({ viewport }) => {
          const upright = viewport.w < 400;
          const side = upright ? 0 : Math.min(176, viewport.w * 0.26);
          const top = upright ? 82 : 0;
          if (upright) drawTabGrid({ ...viewport, h: 72 }, p);
          else {
            const items: NavItem[] = MENU_TABS.map((name) => ({
              id: name,
              label: name,
              icon: iconPainter(tabIcons[name]),
            }));
            list.draw({ ...viewport, w: side }, (view) =>
              drawVerticalTabs(
                ui,
                "tab",
                { x: view.x, y: view.y, w: view.w, h: 0 },
                {
                  sections: [{ items }],
                  value: tab,
                  change: (id) => select(id as MenuTab, p),
                },
              ),
            );
            drawSeparator(
              ui,
              { x: viewport.x + side + 10, y: viewport.y, w: 1, h: viewport.h },
              { vertical: true },
            );
          }
          const page = {
            x: viewport.x + (side && side + 14),
            y: viewport.y + top,
            w: viewport.w - (side && side + 14),
            h: viewport.h - top,
          };
          drawPage(p, page);
        },
      },
    ]);
  };
  return {
    draw,
    get tab() {
      return tab;
    },
    /** Page keys and wheel movement without a pointer position. */
    scroll(delta: number) {
      if (tab === "Crew") editor.page(delta);
      else pages.scrollBy(0, delta);
    },
  };
}
