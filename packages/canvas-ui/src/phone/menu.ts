import type { MenuTab, SystemMenuProps } from "../system-menu";
import type { CanvasUI } from "../toolkit";
import type { Rect } from "../layout";
import type { KitIcon } from "../kit/display/icon";
import { thumbButton } from "../kit/phone/thumb";
import { frame } from "../kit/phone/frame";
import { local, scrollState, scrollView } from "../kit/overlays/parts";

type Section = "Home" | "Settings" | MenuTab;
const state = (ui: CanvasUI) =>
  local(ui, "phone-home", () => ({
    section: "Home" as Section,
    scroll: scrollState(),
  }));
export function menuParent(section: Section): Section | undefined {
  if (section === "Home") return;
  if (section === "Settings" || section === "Vessel") return "Home";
  return "Settings";
}
function go(ui: CanvasUI, section: Section) {
  const menu = state(ui);
  menu.section = section;
  menu.scroll.offset = 0;
  ui.focus = "";
  ui.invalidate();
}
export function backMenu(ui: CanvasUI) {
  const parent = menuParent(state(ui).section);
  if (!parent) return false;
  go(ui, parent);
  return true;
}
export function menu(
  ui: CanvasUI,
  p: SystemMenuProps,
  icons: Record<MenuTab, KitIcon>,
  select: (tab: MenuTab) => void,
  draw: (r: Rect) => void,
) {
  const nav = state(ui),
    title = nav.section;
  const page = frame(
    ui,
    { id: "system-menu", title: title === "Vessel" ? "Ship" : title },
    () => {
      if (!backMenu(ui)) p.close();
    },
  );
  if (title !== "Home" && title !== "Settings") return draw(page);
  type Tile = [string, string, KitIcon, () => void, boolean?];
  const entries: Tile[] = [];
  function tab(name: MenuTab) {
    entries.push([
      "tab-" + name,
      name === "Vessel" ? "Ship" : name,
      icons[name],
      () => {
        select(name);
        go(ui, name);
      },
    ]);
  }
  const service = (id: string, icon: KitIcon) => {
    const found = p.vessel.services.find((s) => s.id === id);
    if (found && p.vessel.open)
      entries.push([
        "open-" + id,
        found.label,
        icon,
        () => p.vessel.open?.(id),
      ]);
  };
  if (title === "Home") {
    const command = (id: string) => {
      const choice = p.commands.find((c) => c.id === "open-" + id);
      if (choice && !choice.disabled)
        entries.push([
          choice.id,
          choice.label,
          choice.icon,
          choice.run,
          choice.selected,
        ]);
    };
    command("inventory");
    command("chart");
    service("quests", "task-list");
    command("character");
    command("ship");
    tab("Vessel");
    service("ship-systems", "bolt");
    command("skills");
    command("factions");
    entries.push([
      "phone-settings",
      "Settings",
      "settings",
      () => go(ui, "Settings"),
    ]);
    command("view");
    command("combat");
  } else {
    for (const item of [
      "Controls",
      "Display",
      "Graphics",
      "Audio",
      "Crew",
      "Account",
    ] as const)
      tab(item);
    service("developer", "settings");
    entries.push(["camera", "Reset camera", "camera", p.resetCamera]);
  }
  const columns = page.w < 376 ? 2 : page.w >= 570 ? 5 : page.w >= 460 ? 4 : 3,
    rows = Math.ceil(entries.length / columns),
    gap = 10;
  const height = Math.min(
    106,
    Math.max(
      ui.scale > 1 ? 52 : 68,
      Math.floor((page.h - (rows - 1) * gap) / rows),
    ),
  );
  scrollView(ui, "home-tiles", page, nav.scroll, (r) => {
    const w = (r.w + gap) / columns - gap;
    entries.forEach(([id, label, icon, act, selected], i) => {
      const box = {
        x: r.x + (i % columns) * (w + gap),
        y: r.y + Math.floor(i / columns) * (height + gap),
        w,
        h: height,
      };
      thumbButton(ui, id, label, icon, box, act, { selected });
    });
    return rows * (height + gap) - gap;
  });
}
