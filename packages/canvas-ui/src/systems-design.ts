import { nameText } from "./kit/display/text";
import type { Scene } from "@babylonjs/core/scene";
import { SHIP_COMPONENT_CHANNEL_UNITS } from "@sidereal/content/ship-components";
import {
  DESIGN_CHANNELS,
  type DesignChannel,
  type DesignComponent,
  type SystemsDesign,
} from "@sidereal/sim/ship-systems-design";
import {
  drawSegmented,
  drawSwitch,
  drawToggleGroup,
} from "./kit/choices/toggles";
import { drawFactList } from "./kit/data/facts";
import { drawRowContent } from "./kit/data/list-row";
import { drawStatusMessage } from "./kit/data/paint";
import { createScrollArea } from "./kit/data/scroll-area";
import { createVirtualList } from "./kit/data/virtual-list";
import {
  drawButton,
  drawIcon,
  drawIconButton,
  drawSectionHeading,
  drawSurface,
  drawText,
  type KitIcon,
} from "./kit/display";
import type { Rect } from "./layout";
import {
  drawRoutePlanner,
  routePlannerHeight,
  type RoutePlanner,
} from "./route-planner";
export type { RouteEdit, RoutePlanner } from "./route-planner";
import { sceneSurface } from "./scene-surface";
import { CanvasUI, palette } from "./toolkit";
import { planningDeckLayout } from "./systems-design-layout";
const NAMES: Record<DesignChannel, string> = {
  power: "Power",
  data: "Data",
  coolant: "Coolant",
  fuel: "Fuel",
  ventilation: "Ventilation",
  quantum: "Quantum fuel",
};
const ICONS: Record<DesignChannel, KitIcon> = {
  power: "bolt",
  data: "network",
  coolant: "snowflake",
  fuel: "fuel",
  ventilation: "life-support",
  quantum: "fuel",
};
const DIRECTIONS: Record<string, string> = { in: "Input", out: "Output" };
const metres = (v: number) => v.toFixed(2) + " m";
export type SystemsInspectionActions = {
  close: () => void;
  plan: RoutePlanner;
  route: (id: string | undefined) => void;
  select: (id: string | undefined) => void;
  channels: (channels: readonly DesignChannel[]) => void;
  belowOnly: (below: boolean) => void;
  deck: (mode: "hidden" | "lifted") => void;
  fit: () => void;
  focus: (id: string) => void;
  viewport: (r: Rect, width: number, height: number) => void;
};
/** The real in-game painter and control/input contract over the inspection scene. */
export function createSystemsInspectionUI(
  canvas: HTMLCanvasElement,
  scene: Scene,
  model: SystemsDesign,
  name: string,
  actions: SystemsInspectionActions,
  /** Where each part is, in words. Two parts of one name differ in it. */
  places: ReadonlyMap<string, string> = new Map(),
) {
  const ui = new CanvasUI(canvas, sceneSurface(scene), {
    label:
      "Sidereal planning deck. Local preview only. Drag to orbit, right drag to pan, scroll to zoom. F6 focuses controls. Escape closes inspection.",
  });
  let selected: string | undefined =
    model.components.find((c) => c.id === "mount:reactor")?.id ??
    model.components[0]?.id;
  let below = false,
    deck: "hidden" | "lifted" = "hidden";
  let channels: DesignChannel[] = ["power"],
    status = "Loading machinery…",
    error = "";
  /** On an upright phone one pane shows the equipment or the details. */
  let pane: "equipment" | "details" = "equipment";
  let layout = planningDeckLayout(1280, 800);
  const list = createVirtualList<DesignComponent>(ui, "equipment", {
    label: "Equipment",
  });
  const details = createScrollArea(ui, "inspector", { label: "details" });
  const partName = (id: string) =>
    model.components.find((c) => c.id === id)?.name ?? "Another part";
  const under = model.components.filter((c) => c.belowDeck);
  const counts = new Map(
    DESIGN_CHANNELS.map((ch) => [
      ch,
      model.routes.filter((r) => r.channel === ch).length,
    ]),
  );
  /** Few ships have a jump drive: the others have no pipe for it to show. */
  const shown = DESIGN_CHANNELS.filter(
    (ch) => ch !== "quantum" || counts.get(ch),
  );
  const notices = [
    model.unconnected.length &&
      `${model.unconnected.length} inputs have no compatible source`,
    model.unsupportedChannels.length &&
      `Not shown: ${model.unsupportedChannels.join(", ")}`,
  ].filter((text): text is string => !!text);
  ui.focus = "systems-close";
  ui.keyboard = true;
  const change = () => ui.invalidate();
  const attached = () =>
    model.routes.filter(
      (r) =>
        r.from.startsWith(`${selected}/`) || r.to.startsWith(`${selected}/`),
    );
  const connections = () =>
    attached().filter((r) => channels.includes(r.channel));
  /** The end of a route that is not the selected equipment. */
  const otherEnd = (r: { from: string; to: string }) =>
    (r.from.startsWith(`${selected}/`) ? r.to : r.from).split("/")[0];
  let routeId = connections()[0]?.id;
  const select = (id: string | undefined) => {
    selected = id;
    if (id) list.reveal(id);
    details.scrollTo({ y: 0 });
    routeId = connections()[0]?.id;
    actions.select(id);
    actions.route(routeId);
    change();
  };
  if (selected) list.reveal(selected);
  ui.escape = actions.close;
  ui.scroll = (delta, x) => {
    // Under a pointer the panes take the wheel themselves.
    if (x === undefined) details.scrollBy(0, delta);
  };

  function drawToolbar() {
    const { mode, fit } = layout;
    drawSegmented(ui, "deck", mode, {
      label: "Deck",
      options: [
        { value: "hidden", label: "Hide deck" },
        { value: "lifted", label: "Lift deck" },
      ],
      value: deck,
      change: (next) => {
        deck = next;
        actions.deck(next);
        change();
      },
    });
    if (fit.w < 90)
      drawIconButton(ui, "fit", "fullscreen", "Fit ship", fit, actions.fit, {
        variant: "secondary",
      });
    else
      drawButton(ui, "fit", "Fit ship", fit, actions.fit, {
        icon: fit.w >= 100 ? "fullscreen" : undefined,
        fontSize: 15,
      });
    const rows =
      layout.channels.length > 1
        ? [shown.slice(0, 3), shown.slice(3)]
        : [shown];
    rows.forEach((row, i) => {
      // Names matter more than icons, and icons more than counts.
      const each = layout.channels[i].w / row.length - 6;
      const icons = layout.stacked || each >= 120 || each < 96;
      drawToggleGroup(ui, "channel", layout.channels[i], {
        label: "Channel",
        options: row.map((ch) => ({
          value: ch,
          label: NAMES[ch],
          count: layout.stacked || each < 150 ? undefined : counts.get(ch),
          icon: icons
            ? (ui, r, color) => drawIcon(ui, r, ICONS[ch], { color })
            : undefined,
        })),
        value: channels.filter((ch) => row.includes(ch)),
        change: (next) => {
          const added = next.find((ch) => !channels.includes(ch));
          channels = DESIGN_CHANNELS.filter((ch) =>
            row.includes(ch) ? next.includes(ch) : channels.includes(ch),
          );
          // Show a newly enabled circuit at once, even beside another channel.
          const available = connections();
          routeId = (
            available.find((r) => r.channel === added) ??
            available.find((r) => r.id === routeId) ??
            available[0]
          )?.id;
          details.scrollTo({ y: 0 });
          actions.channels(channels);
          actions.route(routeId);
          change();
        },
      });
    });
  }

  function drawEquipment(r: Rect) {
    drawSurface(ui, r, { kind: "inset" });
    const box = { x: r.x + 10, y: r.y + 8, w: r.w - 20 };
    const shown = below ? under : model.components;
    drawSwitch(
      ui,
      "under-floor",
      { ...box, x: box.x - 6, w: box.w + 12, h: 0 },
      {
        label: "Under floor only",
        on: below,
        change: (next) => {
          below = next;
          actions.belowOnly(next);
          if (next && !under.some((c) => c.id === selected))
            select(under[0]?.id);
          change();
        },
      },
    );
    const top = ui.pointerType === "touch" ? 52 : 40;
    list.draw(
      { ...box, y: r.y + top + 2, h: r.h - top - 8 },
      {
        items: shown,
        keyOf: (c) => c.id,
        labelOf: (c) => c.name,
        rowHeight: 48,
        gap: 3,
        mode: "single",
        selected: new Set(selected ? [selected] : []),
        onSelect: (_, id) => {
          select(id);
          pane = "details";
        },
        status: shown.length
          ? undefined
          : {
              kind: "empty",
              title: "No under-floor equipment",
              detail: "Turn the filter off to see all installations.",
            },
        render: (c, at, state) =>
          drawRowContent(
            ui,
            "equipment-" + c.id,
            at,
            { title: c.name, detail: places.get(c.id), card: true },
            state,
          ),
      },
    );
  }

  function drawPort(
    x: number,
    y: number,
    w: number,
    icon: KitIcon,
    a: string,
    b: string,
  ) {
    drawIcon(ui, { x, y: y + 2, w: 16, h: 16 }, icon, { color: palette.blue });
    drawText(ui, a, x + 26, y, { size: 14, width: w - 26 });
    drawText(ui, b, x + 26, y + 18, {
      size: 13,
      color: palette.muted,
      width: w - 26,
    });
    return 42;
  }

  function drawInspector(r: Rect) {
    drawSurface(ui, r, { kind: "inset" });
    const component = model.components.find((c) => c.id === selected);
    if (!component) {
      drawStatusMessage(ui, "inspector", r, {
        kind: "empty",
        title: "Nothing selected",
        detail: "Select equipment to see its ports and routes.",
      });
      return;
    }
    const x = r.x + 12;
    drawText(ui, component.name, x, r.y + 13, {
      name: true,
      size: 18,
      width: r.w - 64,
    });
    drawIconButton(
      ui,
      "inspector-focus",
      "locate",
      "Focus the view on " + component.name,
      { x: r.x + r.w - 42, y: r.y + 6, w: 34, h: 32 },
      () => actions.focus(component.id),
    );
    details.draw(
      { x: r.x + 12, y: r.y + 44, w: r.w - 18, h: r.h - 50 },
      (view) => {
        const { x } = view;
        const w = view.w - 6;
        let y = view.y;
        const heading = (title: string, trailing?: string) => {
          y +=
            drawSectionHeading(ui, { x, y, w, h: 18 }, title, {
              trailing,
              size: 15,
            }) + 9;
        };
        const routes = attached();
        const choices = connections(),
          index = choices.findIndex((r) => r.id === routeId),
          route = choices[index];
        if (route) {
          drawRoutePlanner(
            ui,
            { x, y, w, h: routePlannerHeight },
            actions.plan.read(route.id),
            `${NAMES[route.channel]} · ${partName(otherEnd(route))}`,
            index,
            choices.length,
            (i) => {
              routeId = choices[i].id;
              actions.route(routeId);
              change();
            },
            (step) => {
              actions.plan.edit(route.id, step);
              change();
            },
          );
          y += routePlannerHeight - 16;
        } else {
          drawText(
            ui,
            routes.length
              ? "Turn on a matching channel"
              : "No routed connections",
            x,
            y,
            { size: 14, color: palette.gold, width: w },
          );
          y += 28;
        }
        y +=
          drawFactList(
            ui,
            { x, y, w, h: 0 },
            [
              { label: "Size", value: component.definition.sizeClass },
              {
                label: "Mass",
                value:
                  Math.round(component.definition.massKg).toLocaleString() +
                  " kg",
              },
              {
                label: component.belowDeck ? "Under floor" : "Above floor",
                value: metres(component.placement.position[2]),
              },
            ],
            { size: 14 },
          ) + 16;
        heading("Service ports", String(component.ports.length));
        for (const p of component.ports)
          y += drawPort(
            x,
            y,
            w,
            ICONS[p.channel as DesignChannel] ?? "plug",
            `${NAMES[p.channel as DesignChannel] ?? p.channel} · ${DIRECTIONS[p.direction] ?? "Both ways"}`,
            `${p.capacity.toLocaleString()} ${SHIP_COMPONENT_CHANNEL_UNITS[p.channel]}`,
          );
        y += 10;
        heading("Proposed connections", String(routes.length));
        for (const r of routes) {
          const id = otherEnd(r);
          const other = model.components.find((c) => c.id === id);
          y += drawPort(
            x,
            y,
            w,
            ICONS[r.channel],
            `${r.from.startsWith(`${selected}/`) ? "To" : "From"} ${other?.name ?? "equipment"}`,
            [NAMES[r.channel], places.get(id)].filter(Boolean).join(" · "),
          );
        }
        return y - view.y;
      },
    );
  }

  function drawFooter() {
    const { footer } = layout;
    notices.forEach((text, i) => {
      const y = footer.y - 19 * (notices.length - i);
      drawIcon(ui, { x: footer.x, y, w: 14, h: 14 }, "warning", {
        color: palette.gold,
      });
      drawText(ui, text, footer.x + 20, y, {
        size: 13,
        color: palette.gold,
        width: footer.w - 20,
      });
    });
    const plan = actions.plan.notice();
    const saved =
      plan && !layout.stacked
        ? drawText(ui, plan, footer.x + footer.w, footer.y, {
            size: 13,
            align: "right",
            color: palette.muted,
            width: footer.w * 0.5,
          }) + 16
        : 0;
    drawText(
      ui,
      error || status || "Drag to orbit · right drag to pan · wheel to zoom",
      footer.x,
      footer.y,
      {
        size: 13,
        color: error ? palette.red : palette.muted,
        width: footer.w - saved,
      },
    );
  }

  ui.draw = () => {
    layout = planningDeckLayout(ui.width, ui.height, notices.length);
    const { frame, viewport, switcher } = layout;
    ui.viewportWindow(
      "systems",
      "Planning deck",
      frame,
      viewport,
      actions.close,
    );
    actions.viewport(viewport, ui.width, ui.height);
    if (frame.w >= 640)
      drawText(
        ui,
        `${nameText(name)} · Local plan · Live ship unchanged`,
        frame.x + frame.w - 58,
        frame.y + 15,
        { size: 14, align: "right", color: palette.muted, width: frame.w / 2 },
      );
    drawToolbar();
    if (switcher)
      drawSegmented(ui, "pane", switcher, {
        label: "Pane",
        options: [
          {
            value: "equipment",
            label: "Equipment",
            count: model.components.length,
          },
          { value: "details", label: "Details" },
        ],
        value: pane,
        change: (next) => {
          pane = next;
          change();
        },
      });
    if (!switcher || pane === "equipment") drawEquipment(layout.equipment);
    if (!switcher || pane === "details") drawInspector(layout.inspector);
    drawFooter();
    canvas.setAttribute(
      "aria-description",
      `Planning deck. Local routing preview for ${name}. ${(below ? under : model.components).length} equipment installations. ${channels.join(", ")} routes. ${model.components.find((c) => c.id === selected)?.name ?? "Select equipment"}. ${error || status}`,
    );
  };
  return {
    select,
    status(value: string) {
      status = value;
      change();
    },
    error(value: string) {
      error = value;
      change();
    },
    snapshot: () => ({
      selected,
      routeId,
      plan: routeId ? actions.plan.read(routeId) : undefined,
      note: actions.plan.notice(),
      belowOnly: below,
      deck,
      channels: [...channels],
      layout,
      controls: ui.hits.map(({ id, label, rect, disabled }) => ({
        id,
        label,
        rect,
        disabled,
      })),
      status,
      error,
    }),
    dispose: () => ui.dispose(),
  };
}
