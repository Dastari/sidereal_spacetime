/** The windows of the player beside one of a ship: with frames, and in their looks. */
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { createBindings } from "./input/bindings";
import { createPlayerControls } from "./input/controls";
import { drawSegmented } from "./kit/choices/toggles";
import type { KitPage, KitPageFrame } from "./kit/gallery-page";
import { createPlayerChat, type PlayerLine } from "./player-chat";
import { createSalvageSample } from "./salvage-gallery";
import { windowLooks } from "./screens/window-looks";
import { shipWindowSample } from "./ship-systems-gallery";
import { createSystemMenu } from "./system-menu";
import type { CanvasUI } from "./toolkit";

const SHOWN = ["Bag", "Chat", "Settings", "Ship"] as const;
const THEMES = [
  ...(["plain", "federation", "industrial", "aegis", "helix"] as const),
  ...(["umbra", "medical", "verdant", "riftjack", "corsair"] as const),
];
const names: Partial<Record<ScreenTheme, string>> = { plain: "No faction" };
const nameOf = (theme: ScreenTheme) =>
  names[theme] ?? theme[0]!.toUpperCase() + theme.slice(1);

/** A few lines of every channel. */
const said = (): PlayerLine[] =>
  (
    [
      ["say", "Aisha", "The lift is free again.", false],
      ["radio", "Milo", "Two ore haulers left the belt.", false],
      ["ship", "You", "Fuel is in, we can go.", true],
      ["whisper", "Aisha", "Wait for me at berth 2.", false],
      ["system", "", "You are in the range of the station.", false],
    ] as const
  ).map(([channel, name, body, own], i) => ({
    ...{ id: `line-${i}`, channel, name, body, own, speaker: "" },
    sentMicros: BigInt(1.76e15 + i * 6e7),
  }));

function create(ui: CanvasUI) {
  let shown: (typeof SHOWN)[number] = "Bag",
    look: "Colours" | "Frames" = "Colours",
    theme: ScreenTheme = "federation",
    starting = false;
  const lines = said(),
    bag = createSalvageSample(ui, "ship_wreck"),
    ship = shipWindowSample(ui),
    menu = createSystemMenu(ui),
    chat = createPlayerChat(ui, {
      ...{ actor: () => "sample", read: () => lines, head: () => undefined },
      ...{ release() {}, send: async () => {} },
    }),
    controls = createPlayerControls(createBindings()),
    nothing = () => {};
  const settings = () =>
    menu.draw({
      close() {
        shown = "Bag";
        ui.invalidate();
      },
      commands: [],
      resetCamera: nothing,
      controls,
      display: {
        ...{ reducedMotion: false, motion: nothing, reducedFlash: false },
        ...{ flash: nothing, vistas: [], vista: "", setVista: nothing },
        ...{ scale: ui.scale, setScale: nothing, chatter: true },
        setChatter: nothing,
        looks: look === "Colours",
        setLooks(on) {
          look = on ? "Colours" : "Frames";
          ui.invalidate();
        },
      },
      graphics: [undefined, undefined, undefined],
      vessel: {
        ...{ services: [], name: "Wren", draft: "", setDraft: nothing },
        ...{ rename: nothing, pending: false, facts: [] },
      },
      crew: { look: {}, change: nothing },
      account: {
        ...{ name: "Pilot", kind: "Guest", note: "", transferShown: false },
      },
    });
  return (frame: KitPageFrame) => {
    const { area, viewport } = frame;
    const each = Math.min(420, (area.w - 24) / 2),
      top = { x: area.x, y: area.y, w: each, h: 38 };
    drawSegmented(ui, "window-looks-page", top, {
      label: "Window",
      options: SHOWN.map((value) => ({ value, label: value })),
      value: shown,
      change(value) {
        shown = value;
        starting = value === "Chat";
        ui.invalidate();
      },
    });
    drawSegmented(
      ui,
      "window-looks-look",
      { ...top, x: area.x + each + 12, w: 180 },
      {
        label: "Look",
        options: (["Colours", "Frames"] as const).map((value) => ({
          ...{ value, label: value },
        })),
        value: look,
        change(value) {
          look = value;
          ui.invalidate();
        },
      },
    );
    if (shown === "Ship" && look === "Colours")
      ui.select(
        "window-looks-theme",
        "Faction of the ship",
        THEMES,
        theme,
        { ...top, x: area.x + each + 204, w: 180 },
        (value) => {
          theme = value as ScreenTheme;
          ui.invalidate();
        },
        { format: (value) => nameOf(value as ScreenTheme) },
      );
    const body = { ...area, y: area.y + 52, h: area.h - 52 },
      before = ui.looks;
    ui.looks = look === "Colours" ? windowLooks(theme) : undefined;
    try {
      if (shown === "Settings") settings();
      else if (shown === "Ship") ship({ ...frame, area: body });
      else
        ui.dress("own", () =>
          shown === "Bag"
            ? bag.draw(body, viewport)
            : chat.draw(viewport.y + viewport.h, true),
        );
      // It has to be drawn once before it can be opened.
      if (starting && shown === "Chat") {
        starting = false;
        chat.start();
      }
    } finally {
      ui.looks = before;
    }
    return viewport.h;
  };
}
export const windowLooksPage: KitPage = {
  ...{ id: "window-looks", title: "Colours of the windows", create },
};
