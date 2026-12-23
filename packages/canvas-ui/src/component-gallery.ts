import { rolledWeapon, rollItem } from "@sidereal/sim/item-rolls";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { drawRepairStock } from "./repair-stock";
import { createWindowGallery } from "./window-gallery";
import { createDroneGallery } from "./drone-gallery";
import { createMachineDemo } from "./machines/gallery";
import { drawText } from "./kit/display/text";
import { drawSlot } from "./slot-grid";
import { ITEM_RARITY_PALETTES, type ItemRarity } from "./item-frame";
import { drawReticle, reticleTone } from "./targeting";
import { drawMarker } from "./edge-markers";
import { drawTargetReticle } from "./target-reticle";
import { drawTraces, drawMetrics } from "./telemetry";
import { createDiplomacy } from "./factions";
import { createSkillsWindow, type ProgressState } from "./skills-window";
import {
  drawGroupPicker,
  drawPayload,
  payloadHeight,
  type Warhead,
  type Payload,
} from "./fire-control";
import { drawShipRearm, rearmHeight } from "./ship-rearm";
import { drawChartGrid, drawStationBeacon } from "./tactical-map";
import { drawSystemsGrid } from "./systems-map";
import { createObjectDetailsUI, drawObjectActions } from "./object-details";
import { drawHatchGuidance } from "./hatch-guidance";
import { createDockingPanel } from "./docking-panel";
import { drawTrainingSelectors, trainingGroups } from "./training";
import { createAppearancePicker } from "./appearance-controls";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import { createGearPaintControls, paintViewport } from "./gear-paint-controls";
import type { GearPaint } from "./gear-paint";
import { drawCrewPreview } from "./crew-preview";
import { drawGearRow, gearRowHeight } from "./gear-list";
import { drawControlsGuide } from "./controls-menu";
import { uiTheme, type ControlVariant } from "@sidereal/ui/theme";
import { grid, type Rect } from "./layout";
import { drawRoutePlanner, routePlannerHeight } from "./route-planner";
import { drawDeckPlacement, deckPlacementLayout } from "./deck-placement";
import { drawServiceChoice } from "./service-window";
import { CanvasUI, palette } from "./toolkit";
import { drawGroundLoot } from "./ground-loot";
import { createRackInventory } from "./rack-inventory";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { itemModel } from "@sidereal/content/item-models";
import { AMMO_ITEM_IDS } from "@sidereal/content/weapon-ammunition";
import {
  freightPaintKey,
  freightPaintWeights,
} from "@sidereal/content/freight-paint";
import { compartmentInterior, drawCompartment } from "./inventory-slots";
import { drawInventoryIcon } from "./inventory";
import { drawGridFocus, itemNavigation } from "./inventory-focus";
import { drawActionBar, HELM_STATUS } from "./action-bar";
import { drawItemActions } from "./item-actions";
import { controlHeight } from "./kit/display/layout";
import { ITEM_CARD_WIDTH, itemCard } from "./item-details";
import {
  drawServiceAction,
  drawImpact,
  drawBearing,
  drawGauge,
  drawStepper,
  drawNotice,
  drawMasthead,
  drawReadout,
  drawResourceMeter,
  drawStages,
  drawGlassMediaFrame,
  drawGlassCard,
  drawGlassTabBar,
} from "./glass-controls";
import { createGlassFocusRing, type GlassFocusItem } from "./glass-focus";
import type { GlassMediaSource, GlassMediaStatus } from "./glass-media";
import { drawHudIcon } from "./hud-icons";
import { CHARACTER_PREVIEW } from "./character-data";
import { drawHudStatus, drawShipActions, drawShipNavigation } from "./ship-hud";
import { airlockCountdown, drawAirlockStatus } from "./airlock-status";
import { drawStationLiftPanel, drawStationWayNotice } from "./station-lift";
import {
  drawStackBadge,
  drawSlotWell,
  drawPlacementTarget,
  drawCapacity,
  drawCountTabs,
  drawSearchField,
} from "./inventory-controls";

export const galleryPages = [
  "Actions",
  "States",
  "Controls",
  "Frames",
  "Status",
  "World labels",
  "Ship HUD",
  "Inventory",
  "Media & Focus",
  "Stock",
  "Skills",
  "Routing",
  "Chart",
  "Training",
  "Telemetry",
  "Contact",
  "Smelter",
  "Recycler",
  "Fabricator",
  "Windows",
  "Factions",
  "Drones",
  "Placement",
] as const;

/** Logical viewport geometry; DPR is owned solely by CanvasUI's texture transform. */
export function galleryLayout(width: number, height: number) {
  const margin = Math.min(
    width < 580 || height < 450 ? 5 : 16,
    width / 20,
    height / 20,
  );
  const frame = {
    x: margin,
    y: margin,
    w: Math.max(0, width - margin * 2),
    h: Math.max(0, height - margin * 2),
  };
  const padding = Math.min(width < 580 ? 10 : 20, frame.w / 12);
  const content = {
    x: frame.x + padding,
    y: Math.min(frame.y + 110, frame.y + frame.h),
    w: Math.max(0, frame.w - padding * 2),
    h: Math.max(0, frame.h - 160),
  };
  const columns = content.w >= 650 ? 3 : content.w >= 380 ? 2 : 1;
  const gap = 12;
  return {
    frame,
    content,
    columns,
    gap,
    cellWidth: Math.max(0, (content.w - gap * (columns - 1)) / columns),
  };
}

/** Developer specimens only: interactions mutate local gallery state, never game actions. */
export function createComponentGallery(
  ui: CanvasUI,
  onClose?: () => void,
  reducedMotion = () =>
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
    false,
  machineArt: Readonly<Record<string, GlassMediaSource>> = {},
) {
  const details = createObjectDetailsUI(ui, {
    action: () => {},
    close: () => {
      page = 0;
    },
  });
  const training = {
    lane: "Range",
    lanes: ["Range", "Corridor", "Ramps"],
    groups: trainingGroups([
      { id: "crew", group: "Uniform", label: "Crew" },
      { id: "pilot", group: "Uniform", label: "Pilot" },
    ]),
    kit: [
      { id: "scanner", label: "Scanner" },
      { id: "tool", label: "Multi-tool" },
    ],
    rate: 1,
    selected: "scanner",
    worn: "crew",
    combat: true,
    crouch: false,
    feedback: "",
    status: "",
    nearby: "",
    targets: [],
  };
  const drawPaint = createGearPaintControls("gallery-paint");
  let paint: GearPaint = {};
  const picker = createAppearancePicker("gallery-create");
  let draft: CrewAppearance = {};
  let visible = false;
  let chairMenu: { x: number; y: number } | undefined;
  let sitting = false;
  let page = 0,
    scrollY = 0,
    maximumScroll = 0;
  let selected = false,
    disabled = false,
    pending = false;
  let enabled = true,
    amount = 0.62,
    text = "Wayfarer",
    clicks = 0;
  let tab: "All" | "Tools" | "Supplies" = "All";
  let query = "";
  const phases = [
    "Connect",
    "Ship",
    "Environment",
    "Crew",
    "Equipment",
    "Render",
  ];
  let phase = "Crew";
  let order = "Name";
  let circuit = 0;
  let node = "A";
  const routes = [
    { axis: 0, offset: 0 },
    { axis: 0, offset: 0 },
  ];
  const prior = routes.map(() => [] as typeof routes);
  const placement = {
    x: 1,
    y: 1,
    turns: 0,
    pending: false,
    note: "Sample only. No ship changes.",
  };
  let weaponGroup: "guns" | "missiles" = "guns";
  const galleryDocking = Array.from({ length: 6 }, createDockingPanel);
  let unlimited = false,
    cruiseActive = false,
    autoDefense = false,
    activeGroup = 1;
  let groupNumber = 1,
    payload: Payload = "standard",
    warhead: Warhead = "he";
  let liftDeck = 1,
    telemetry = true,
    sampleQuantity = "2";
  let inspect = false,
    helmetOn = false;
  let reviewed = 4,
    showNotice = true,
    heading = 15;
  let mediaSample: GlassMediaStatus = "ready";
  let glassTab: "overview" | "loadout" | "locked" = "overview";
  let selectedCard = "gallery-card-ready";
  let message =
    "Examples only. These controls do not change your ship or character.";
  const change = () => ui.invalidate();
  // The kit gallery's Machines section has every machine; these two stay here
  // for the developer panel.
  const art = {
    machine: (v: { facility: string }) => machineArt[v.facility],
    item: (id: string) => machineArt[id],
  };
  const smelter = createMachineDemo(ui, "small-smelter", art);
  const recycler = createMachineDemo(ui, "recycler", art);
  const sampleParts: Record<string, number> = {
    "alloy-sheet": 4,
    "pressure-seal": 1,
    "patch-kit": 2,
    microdrive: 3,
  };
  let sampleRevision = 1n;
  const windowsDemo = createWindowGallery(ui);
  const drones = createDroneGallery(ui);
  const close = () => {
    chairMenu = undefined;
    inspect = false;
    visible = false;
    windowsDemo.close();
    ui.focus = "";
    ui.keyboard = false;
    onClose?.();
    change();
  };
  const federation = {
    id: "federation",
    name: "Federation",
    theirWar: false,
    yourWar: false,
    theirs: 35,
    yours: 5,
  };
  const diplomacy = createDiplomacy(ui, {
    setStanding(_, v) {
      federation.yours = v;
      change();
    },
    setWar(_, v) {
      federation.yourWar = v;
      change();
    },
    sentinelWaypoint: () => {
      message = "Example waypoint set.";
      change();
    },
  });
  const sample: ProgressState & { owned: string[] } = {
    characterId: "sample",
    experience: 1240,
    skills: { gunnery: 1380, exploration: 460 },
    owned: ["cool-hands"],
    dayBonusLeft: 360,
  };
  const skills = createSkillsWindow(ui, {
    learnTalent(node) {
      sample.owned = [...sample.owned, node];
      change();
    },
    resetTalents() {
      sample.owned = [];
      change();
    },
  });
  const rackSlots: (string | null)[] = ["scanner", null, null];
  const rack = createRackInventory(
    ui,
    () => ({
      title: "Survey display",
      slots: rackSlots,
      items: [
        { id: "scanner", name: "Scanner", compatible: true },
        { id: "data-pad", name: "Data pad", compatible: true },
        { id: "drone", name: "Drone", compatible: false },
      ].map((item) => ({
        ...item,
        icon: itemModel(inventoryDefinition(item.id))!.icon!,
      })),
    }),
    (id, slot) => {
      if (slot < 0) rackSlots[rackSlots.indexOf(id)] = null;
      else rackSlots[slot] = id;
    },
    close,
  );
  const example = () => {
    clicks++;
    message = `Example action used ${clicks} ${clicks === 1 ? "time" : "times"}.`;
    change();
  };
  return {
    isOpen: () => visible,
    open(initial?: (typeof galleryPages)[number]) {
      windowsDemo.close();
      if (initial) page = galleryPages.indexOf(initial);
      visible = true;
      scrollY = 0;
      ui.focus = "";
      change();
    },
    close,
    scroll(delta: number, x?: number, y?: number) {
      if (!visible) return false;
      if (galleryPages[page] === "Factions") {
        diplomacy.scroll(delta);
        return true;
      }
      if (galleryPages[page] === "Windows") {
        return windowsDemo.scroll(delta, x, y);
      }
      scrollY = Math.max(0, Math.min(maximumScroll, scrollY + delta));
      ui.focus = "";
      change();
      return true;
    },
    draw() {
      if (!visible) return false;
      ui.modal = true;
      const { frame, content, columns, gap, cellWidth } = galleryLayout(
        ui.width,
        ui.height,
      );
      ui.windowFrame(
        "component-gallery",
        galleryPages[page] === "Fabricator"
          ? "Repair fabricator"
          : galleryPages[page] === "Smelter"
            ? smelter.title
            : galleryPages[page] === "Recycler"
              ? recycler.title
              : "Interface components",
        frame,
        true,
        () => {},
        close,
      );
      const machine = ["Smelter", "Recycler", "Windows"].includes(
        galleryPages[page],
      );
      const shortMachine = machine && frame.h < 362 && frame.w >= 500;
      if (machine) {
        if (shortMachine) content.y = frame.y + 52;
        content.h = frame.y + frame.h - content.y - 9;
      }
      const selector = {
        x: shortMachine ? frame.x + frame.w - 146 : content.x,
        y: frame.y + (shortMachine ? 0 : 52),
        w: shortMachine ? 94 : content.w,
        h: 44,
      };
      ui.button(
        "gallery-previous",
        "‹",
        { ...selector, w: 44 },
        () => {
          windowsDemo.close();
          page = (page + galleryPages.length - 1) % galleryPages.length;
          scrollY = 0;
          change();
        },
        { variant: "ghost" },
      );
      const count = Math.min(
        galleryPages.length,
        Math.max(1, Math.floor((content.w - 96) / 112)),
      );
      const start = Math.min(
        galleryPages.length - count,
        Math.max(0, page - Math.floor(count / 2)),
      );
      const width = (content.w - 96) / count;
      if (!shortMachine && count === 1)
        ui.text(
          galleryPages[page],
          selector.x + 52,
          selector.y + 11,
          17,
          palette.blue,
          Math.max(0, width - 8),
        );
      else if (!shortMachine)
        for (let j = 0; j < count; j++) {
          const index = start + j;
          ui.button(
            "gallery-page-" + index,
            galleryPages[index],
            {
              x: content.x + 49 + j * width,
              y: selector.y,
              w: width - 4,
              h: selector.h,
            },
            () => {
              windowsDemo.close();
              page = index;
              scrollY = 0;
              change();
            },
            { selected: page === index, variant: "ghost" },
          );
        }
      ui.button(
        "gallery-next",
        "›",
        { ...selector, x: selector.x + selector.w - 44, w: 44 },
        () => {
          windowsDemo.close();
          page = (page + 1) % galleryPages.length;
          scrollY = 0;
          change();
        },
        { variant: "ghost" },
      );
      if (galleryPages[page] === "Factions") {
        diplomacy.draw(
          { ...content, w: Math.min(475, content.w) },
          {
            rows: [federation],
            sentinel: {
              factionId: federation.id,
              distanceM: 1832,
              x: 1832,
              y: 0,
            },
          },
        );
        return true;
      }
      if (galleryPages[page] === "Skills") {
        skills.page(content, sample);
        return true;
      }
      if (galleryPages[page] === "Contact") {
        details.draw({
          placementId: "contact",
          name: "Sentinel",
          category: "Defense station",
          stats: [
            { label: "Range", value: "1.78 km" },
            { label: "Shields", value: "72%", meter: 0.72 },
            { label: "Speed", value: "Scan required", unknown: true },
          ],
          status: "Classified",
          summary: "Large scanner unlocks telemetry.",
          actions: [],
        });
        return true;
      }
      details.draw(undefined);
      if (galleryPages[page] === "Training") {
        if (content.h >= 260)
          drawTrainingSelectors(
            ui,
            { ...content, w: Math.min(320, content.w) },
            training,
            (key, value) => {
              if (key === "combat") training.combat = !training.combat;
              if (key === "crouch") training.crouch = !training.crouch;
              if (key === "wear" && value) training.worn = value;
              if (key === "gear" && value) training.selected = value;
              if (key === "speed") training.rate = Number(value);
              if (key === "lane" && value) training.lane = value;
              if (key === "reset") training.rate = 1;
              if (key === "restock") training.selected = "scanner";
              change();
            },
          );
        else
          ui.text(
            "Enlarge the gallery to preview training controls.",
            content.x,
            content.y,
            14,
            palette.muted,
            content.w,
          );
        return true;
      }
      if (galleryPages[page] === "Fabricator") {
        const w = Math.min(450, content.w);
        ui.scrollRegion(content, () => {
          const height = drawRepairStock(
            ui,
            {
              ...content,
              w,
              x: content.x + (content.w - w) / 2,
              y: content.y - scrollY,
            },
            {
              revision: String(sampleRevision),
              hotbar: [],
              carriedMassKg: 0,
              carryLimitKg: 32,
              containers: [
                {
                  id: "demo",
                  kind: "grid",
                  parentItemId: "",
                  name: "Bag",
                  carried: true,
                  width: 4,
                  height: 2,
                  maxMassKg: 24,
                  capacityLitres: 0,
                  amountLitres: 0,
                  liquidType: "",
                },
              ],
              items: Object.entries(sampleParts)
                .filter(([, n]) => n < 5)
                .map(([part, n], x) => ({
                  id: part,
                  definitionId: part,
                  containerId: "demo",
                  equipmentSlot: "",
                  x,
                  y: 0,
                  rotated: false,
                  quantity: 5 - n,
                })),
            },
            {
              deviceId: "example",
              revision: sampleRevision,
              canTransfer: true,
              enabled: true,
              patchCapacity: 64,
              stockJson: JSON.stringify(sampleParts),
              manufacturing: "patch-kit",
              remainingMs: 2200,
              componentId: "drone-bay.md",
              dronesJson: '[{"slot":0,"phase":"welding"}]',
            },
            (input) => {
              if (input.expectedRevision !== sampleRevision) return;
              sampleParts[input.definitionId] += input.itemId
                ? input.quantity
                : -input.quantity;
              sampleRevision++;
              change();
            },
            (id, box) => drawInventoryIcon(ui, inventoryDefinition(id), box),
          );
          maximumScroll = Math.max(0, height - content.h);
        });
        return true;
      }
      if (galleryPages[page] === "Windows") {
        windowsDemo.draw(content);
        return true;
      }
      if (galleryPages[page] === "Recycler") {
        recycler.draw(content);
        return true;
      }
      if (galleryPages[page] === "Drones") {
        maximumScroll = drones(content, scrollY);
        return true;
      }
      if (galleryPages[page] === "Smelter") {
        smelter.draw(content);
        return true;
      }
      if (galleryPages[page] === "Stock") {
        if (content.w >= 278 && content.h >= 428) {
          const w = Math.min(content.w, 376);
          rack.draw({
            ...content,
            x: content.x + (content.w - w) / 2,
            w,
            h: Math.min(content.h, 600),
          });
        } else
          ui.text(
            "Enlarge the gallery to view stock.",
            content.x,
            content.y,
            14,
            palette.muted,
            content.w,
          );
        return true;
      }
      if (galleryPages[page] === "Telemetry") {
        const rows = Math.min(76, content.h * 0.35);
        const width = content.w >= 560 ? (content.w - 16) / 2 : content.w;
        const graph = {
          ...content,
          w: width,
          y: content.y + rows + 10,
          h: content.h - rows - 10,
        };
        drawMetrics(ui, { ...content, w: width, h: rows }, [
          ["Generation", "104 kW", palette.blue],
          ["Load", "61 kW", palette.gold],
        ]);
        drawTraces(
          ui,
          graph,
          ["Generation", "Load"].map((label, i) => ({
            label,
            color: i ? palette.gold : palette.blue,
            points: Array.from({ length: 61 }, (_, x) => ({
              x: x - 60,
              y: i ? 61 + 12 * Math.sin(x * 0.4) : 104 + 4 * Math.cos(x * 0.2),
            })),
          })),
          { start: -60, end: 0, unit: "kW" },
        );
        if (width < content.w) {
          const x = content.x + width + 16;
          drawMetrics(ui, { ...content, x, w: width, h: rows }, [
            ["Motion delivery", "53 ms", palette.blue],
            ["Expected per tick", "50 ms", palette.green],
          ]);
          drawTraces(
            ui,
            { ...graph, x },
            ["Delivery", "Expected"].map((label, i) => ({
              label,
              color: i ? palette.green : palette.blue,
              points: Array.from({ length: 61 }, (_, j) => ({
                x: j - 60,
                y: i
                  ? 50
                  : j >= 29 && j < 32
                    ? NaN
                    : 53 + 4 * Math.sin((j * Math.PI) / 3),
              })),
            })),
            { start: -60, end: 0, unit: "ms", gap: 1.5 },
          );
        }
        return true;
      }
      if (galleryPages[page] === "Chart") {
        ui.ctx.save();
        ui.ctx.beginPath();
        ui.ctx.rect(content.x, content.y, content.w, content.h);
        ui.ctx.clip();
        const view = { x: 0, y: 0, scale: 4 };
        drawChartGrid(ui, content, view);
        drawStationBeacon(
          ui,
          content,
          view,
          { x: 0, y: 0, distanceM: 1832 },
          federation,
        );
        ui.ctx.restore();
        return true;
      }
      if (galleryPages[page] === "Routing") {
        const w = Math.min(content.w, 288);
        const r = {
          ...content,
          w,
          x: content.x + (content.w - w) / 2,
          h: routePlannerHeight,
        };
        const bend = routes[circuit];
        const stack = prior[circuit];
        if (content.h >= routePlannerHeight)
          drawRoutePlanner(
            ui,
            r,
            {
              axis: bend.axis ? "Y" : "X",
              coordinate: bend.offset,
              length: 5 + Math.abs(bend.offset),
              changed: !!(bend.axis || bend.offset),
              canUndo: stack.length > 0,
              canLess: bend.offset > -5,
              canMore: bend.offset < 5,
              canFlip: true,
            },
            circuit ? "Data · Flight computer" : "Power · Battery",
            circuit,
            2,
            (i) => {
              circuit = i;
              change();
            },
            (step) => {
              if (step === "undo") {
                routes[circuit] = stack.pop() ?? bend;
              } else {
                stack.push({ ...bend });
                if (stack.length > 24) stack.shift();
                if (step === "reset") routes[circuit] = { axis: 0, offset: 0 };
                else if (step === "flip") bend.axis = 1 - bend.axis;
                else bend.offset += step === "less" ? -0.5 : 0.5;
              }
              change();
            },
          );
        else
          ui.text("Enlarge to edit routes.", r.x, r.y, 13, palette.muted, r.w);
        if (content.h >= routePlannerHeight + 155) {
          const points = new Map<string, [number, number]>([
            ["A", [-2, 0]],
            ["B", [2, 0]],
          ]);
          drawSystemsGrid(
            ui,
            { ...content, y: content.y + routePlannerHeight + 8, h: 150 },
            {
              hulls: [
                {
                  loops: [
                    [
                      [-3, -1],
                      [3, -1],
                      [3, 1],
                      [-3, 1],
                    ],
                  ],
                  plate: false,
                },
              ],
              walls: [],
              locations: points,
              thermal: new Map(),
              planned: [],
              installed: [],
              skipped: 0,
            },
            Array.from(points, ([id, position]) => ({
              id,
              position,
              label: id,
            })),
            [
              {
                from: "A",
                to: "B",
                channel: circuit ? "data" : "power",
                points: [...points.values()],
              },
            ],
            node,
            (id) => {
              node = id;
              change();
            },
          );
        }
        return true;
      }
      if (galleryPages[page] === "Placement") {
        const width = placement.turns % 2 ? 1 : 2;
        const height = 3 - width;
        const covered = (x: number, y: number) =>
          x >= placement.x &&
          x < placement.x + width &&
          y >= placement.y &&
          y < placement.y + height;
        const problem =
          placement.x + width > 5 || placement.y + height > 3
            ? "Outside the deck grid."
            : covered(3, 1)
              ? "This cell is already occupied."
              : undefined;
        const sample = placement.pending ? 2 : problem ? 1 : 0;
        const selectCell = (x: number, y: number, pending = false) => {
          Object.assign(placement, {
            x,
            y,
            pending,
            note: "Sample only. No ship changes.",
          });
          change();
        };
        if (content.h >= 169) {
          const positions = grid({ ...content, h: 34 }, 3, 3);
          ["Clear", "Blocked", "Saving"].forEach((label, index) =>
            ui.button(
              "gallery-placement-" + index,
              label,
              positions[index],
              () => selectCell(index === 1 ? 3 : 1, 1, index === 2),
              { selected: sample === index, variant: "secondary" },
            ),
          );
        }
        const space = deckPlacementLayout(content).panel.y - content.y - 92;
        const step = Math.min(
          72,
          Math.floor(content.w / 5),
          Math.floor(space / 3),
        );
        if (step >= 32) {
          ui.text(
            "Choose a cell, then rotate or apply.",
            content.x,
            content.y + 53,
            15,
            palette.muted,
            content.w,
          );
          const left = content.x + (content.w - step * 5) / 2;
          const top = content.y + 77 + (space - step * 3) / 2;
          for (let i = 0; i < 15; i++) {
            const x = i % 5,
              y = Math.floor(i / 5);
            const r = {
              x: left + step * x + 2,
              y: top + step * y + 2,
              w: step - 4,
              h: step - 4,
            };
            const occupied = x === 3 && y === 1;
            const current = covered(x, y);
            ui.button("gallery-cell-" + i, "", r, () => selectCell(x, y), {
              variant: current
                ? problem
                  ? "warning"
                  : "primary"
                : "secondary",
              disabled: placement.pending,
              description: `Cell ${x}, ${y}${occupied ? ", occupied" : current ? ", selected" : ""}`,
            });
            if (occupied || (x === placement.x && y === placement.y))
              drawHudIcon(
                ui,
                {
                  x: r.x + r.w / 4,
                  y: r.y + r.h / 4,
                  w: r.w / 2,
                  h: r.h / 2,
                },
                "cargo",
                { color: occupied ? palette.gold : palette.text },
              );
          }
        }
        if (content.h >= 108)
          drawDeckPlacement(
            ui,
            () => ({
              title: "Medium cargo crate",
              baseZM: 0.5,
              x: placement.x,
              y: placement.y,
              width,
              height,
              quarterTurns: placement.turns,
              pending: placement.pending,
              problem,
              rotate: () => {
                placement.turns = (placement.turns + 1) % 4;
                change();
              },
              cancel: () => {
                placement.turns = 0;
                selectCell(1, 1);
                placement.note = "Sample placement reset.";
              },
              confirm: () => {
                placement.note = "Sample placement applied.";
                change();
              },
            }),
            content,
          );
        ui.text(
          placement.note,
          content.x,
          frame.y + frame.h - 35,
          13,
          palette.muted,
          content.w,
        );
        return true;
      }
      if (galleryPages[page] === "World labels") {
        // A moving projected pile exercises the production painter and hits.
        ui.fluid = true;
        ui.invalidate();
        const drift = Math.sin(performance.now() / 2000) * 24;
        drawGroundLoot(
          ui,
          ["scanner", "power-cell", "flashlight"].map((definitionId, i) => ({
            id: `gallery-${i}`,
            definitionId,
            localX: 0,
            localY: 0,
            reachable: i !== 2,
            x: (content.x + content.w / 2 + drift) * ui.scale,
            y: (content.y + Math.max(75, content.h / 2) + i * 2) * ui.scale,
          })),
          example,
          pending,
        );
        return true;
      }
      const controls: (() => void)[] = [];
      const heights: number[] = [];
      const add = (height: number, draw: (r: Rect) => void) => {
        const i = controls.length,
          row = Math.floor(i / columns),
          col = i % columns;
        const y =
          content.y -
          scrollY +
          heights.slice(0, row).reduce((sum, h) => sum + h + gap, 0);
        heights[row] = Math.max(heights[row] ?? 0, height);
        controls.push(() =>
          draw({
            x: content.x + col * (cellWidth + gap),
            y,
            w: cellWidth,
            h: height,
          }),
        );
      };
      if (page === 0) {
        for (const variant of [
          "primary",
          "secondary",
          "ghost",
          "danger",
          "success",
          "warning",
        ] satisfies ControlVariant[])
          add(70, (r) => {
            ui.text(variant, r.x, r.y, 14, palette.muted);
            ui.button(
              `gallery-${variant}`,
              `${variant[0].toUpperCase()}${variant.slice(1)} action`,
              { ...r, y: r.y + 24, h: 44 },
              example,
              { variant },
            );
          });
        add(70, (r) => {
          ui.text("Key hint", r.x, r.y, 14, palette.muted);
          ui.button(
            "gallery-key",
            "E   Use example",
            { ...r, y: r.y + 24, h: 44 },
            example,
          );
        });
        add(70, (r) => {
          ui.text("Confirmation", r.x, r.y, 14, palette.muted);
          ui.button(
            "gallery-confirm",
            "Reset sample",
            { ...r, y: r.y + 24, h: 44 },
            () => {
              reviewed = 1;
              showNotice = true;
              change();
            },
            {
              variant: "danger",
              confirmation: {
                title: "Reset sample?",
                message:
                  "Reset the example counter to one. Your game is unaffected.",
                accept: "Reset",
              },
            },
          );
        });
        add(70, (r) => {
          ui.text("Counter", r.x, r.y, 14, palette.muted);
          drawStepper(
            ui,
            "gallery-count",
            { ...r, y: r.y + 24, h: 44 },
            reviewed,
            1,
            12,
            (v) => {
              reviewed = v;
              change();
            },
            { label: "quantity" },
          );
        });
        add(100, (r) => {
          if (showNotice)
            drawNotice(
              ui,
              "gallery-dismiss",
              r,
              "Interface ready",
              "Use the controller bumpers or Tab to move focus.",
              "success",
              () => {
                showNotice = false;
                change();
              },
            );
          else
            ui.button("gallery-notice", "Show notice", { ...r, h: 40 }, () => {
              showNotice = true;
              change();
            });
        });
      } else if (page === 1) {
        add(44, (r) =>
          ui.toggle("gallery-selected", "Selected", selected, r, (v) => {
            selected = v;
            change();
          }),
        );
        add(44, (r) =>
          ui.toggle("gallery-disabled", "Disabled", disabled, r, (v) => {
            disabled = v;
            change();
          }),
        );
        add(44, (r) =>
          ui.toggle("gallery-pending", "Pending", pending, r, (v) => {
            pending = v;
            change();
          }),
        );
        add(100, (r) => {
          ui.text(
            "Combine states; focus with F6 / Tab",
            r.x,
            r.y,
            14,
            palette.muted,
            r.w,
          );
          ui.button(
            "gallery-composed",
            "Example action",
            { ...r, y: r.y + 42, h: 44 },
            example,
            { variant: "primary", selected, disabled, pending },
          );
        });
      } else if (page === 2) {
        add(cellWidth >= 560 ? 560 : 1060, (r) => drawControlsGuide(ui, r));
        add(72, (r) => {
          ui.text("Text field example", r.x, r.y, 14, palette.muted);
          ui.input(
            "gallery-input",
            "Example ship name",
            text,
            { ...r, y: r.y + 24, h: 44 },
            (v) => {
              text = v;
              change();
            },
          );
        });
        add(72, (r) => {
          ui.text("Toggle", r.x, r.y, 14, palette.muted);
          ui.toggle(
            "gallery-toggle",
            "Example switch",
            enabled,
            { ...r, y: r.y + 24, h: 44 },
            (v) => {
              enabled = v;
              change();
            },
          );
        });
        add(72, (r) =>
          ui.slider("gallery-slider", "Example value", amount, r, (v) => {
            amount = v;
            change();
          }),
        );
        add(110, (r) => {
          ui.panel(r);
          ui.paragraph(
            "Canvas inputs own keyboard editing and clipboard actions. Native credentials remain with the OAuth provider.",
            { ...r, x: r.x + 12, y: r.y + 12, w: r.w - 24 },
            14,
          );
        });
      } else if (page === 3) {
        add(130, (r) => {
          ui.panel(r);
          ui.text("Panel", r.x + 14, r.y + 14, 24, palette.blue);
          ui.paragraph(
            "A clipped navy surface with quiet borders and small luminous edges.",
            { ...r, x: r.x + 14, y: r.y + 50, w: r.w - 28 },
            14,
          );
        });
        add(130, (r) => {
          ui.panel(r, true);
          ui.text("Raised card", r.x + 14, r.y + 14, 24);
          ui.paragraph(
            "Opaque enough to keep controls readable above bright ship art.",
            { ...r, x: r.x + 14, y: r.y + 50, w: r.w - 28 },
            14,
          );
        });
        add(130, (r) => {
          ui.panel(r);
          ui.text("Inventory slots", r.x + 14, r.y + 14, 20);
          const cell = Math.min(48, (r.w - 40) / 3);
          for (let i = 0; i < 3; i++)
            ui.button(
              `gallery-slot-${i}`,
              String(i + 1),
              { x: r.x + 14 + i * (cell + 6), y: r.y + 58, w: cell, h: cell },
              example,
              { selected: i === 0, disabled: i === 2 },
            );
        });
        add(175, (r) => {
          const viewport = {
            x: r.x + 12,
            y: r.y + 54,
            w: r.w - 24,
            h: r.h - 68,
          };
          ui.viewportWindow(
            "gallery-viewport",
            "Viewport window",
            r,
            viewport,
            example,
          );
          ui.text(
            "Transparent3D workspace sample",
            viewport.x + 6,
            viewport.y + 12,
            14,
            palette.muted,
            viewport.w - 12,
          );
        });
        add(155, (r) => {
          ui.panel(r);
          ui.text("Equipment list", r.x + 12, r.y + 10, 20);
          ui.listButton(
            "gallery-list-active",
            "Selected equipment",
            "Elevation and slot detail",
            { x: r.x + 12, y: r.y + 42, w: r.w - 24, h: 48 },
            example,
            true,
          );
          ui.listButton(
            "gallery-list-rest",
            "Equipment",
            "Resting list control",
            { x: r.x + 12, y: r.y + 98, w: r.w - 24, h: 48 },
            example,
          );
        });
        add(150, (r) => {
          ui.panel(r);
          ui.text("Clipped content", r.x + 12, r.y + 10, 20);
          ui.scrollRegion(
            { x: r.x + 12, y: r.y + 42, w: r.w - 24, h: 92 },
            () => {
              ui.listButton(
                "gallery-clip",
                "Partial row",
                "Hit area follows visible content",
                { x: r.x + 12, y: r.y + 108, w: r.w - 24, h: 48 },
                example,
              );
            },
          );
        });
      } else if (galleryPages[page] === "Ship HUD") {
        add(52, (r) =>
          ui.button("gallery-chair", "Seat actions", { ...r, h: 40 }, () => {
            chairMenu = { x: r.x * ui.scale, y: r.y * ui.scale };
            change();
          }),
        );
        add(108, (r) => {
          ui.panel(r);
          drawHatchGuidance(
            ui,
            ["Closed · Unlocked", "Open", "Locked"].map((status, i) => ({
              x: (r.x + ((i + 0.5) * r.w) / 3) * ui.scale,
              y: (r.y + 14) * ui.scale,
              dx: 0,
              dy: 22,
              status,
            })),
            reducedMotion(),
          );
        });
        const atCargoBay = [
          { aboard: 6, waiting: 0, flying: 0, stored: 2 },
          {
            aboard: 0,
            waiting: 4,
            flying: 2,
            stored: 2,
            wait: "Landing zone full",
          },
        ];
        for (const [i, phase] of [
          "",
          "assigned",
          "hold",
          "docked",
          ...atCargoBay.map(() => "docked"),
        ].entries())
          add(i > 3 ? 240 : i ? 152 : 290, (r) =>
            galleryDocking[i]!.draw(
              ui,
              r,
              {
                station: "Keystone",
                phase,
                rangeM: 640,
                free: ["N1", "N2", "H2"].map((id) => ({
                  id,
                  place: id === "H2" ? "Hangars" : "The Wharf",
                })),
                berthId: phase && phase !== "hold" ? (i > 3 ? "C1" : "N2") : "",
                queue: 2,
                cargo: atCargoBay[i - 4],
                approach:
                  phase === "assigned"
                    ? {
                        text: "Fly down the lane to N2.",
                        distanceM: 212,
                        speedMs: 24,
                        offsetM: 3,
                      }
                    : undefined,
                pending: false,
              },
              {
                requestBerth: example,
                cancelBerth: example,
                leaveBerth: example,
                moveCargo: example,
                stopCargo: example,
              },
              change,
            ),
          );
        add(104, (r) =>
          drawShipNavigation(
            ui,
            r,
            "Wayfarer",
            {
              flight: "Core powered",
              cruiseAvailable: true,
              cruiseActive,
              cruiseSpeed: 1250,
            },
            {
              cruise: () => {
                cruiseActive = !cruiseActive;
                change();
              },
              navigation: example,
              map: example,
              systems: example,
              autopilot: example,
              factions: example,
            },
          ),
        );
        add(HELM_STATUS.h, (r) => {
          drawHudStatus(
            ui,
            { ...r, w: Math.min(r.w, HELM_STATUS.w) },
            {
              name: "Wayfarer",
              mode: "Helm",
              speed: telemetry ? 22.4 : undefined,
              heading: telemetry ? heading : undefined,
              mass: telemetry ? 85000 : undefined,
              ship: {
                integrity: telemetry
                  ? {
                      hp: Math.round(960 * amount),
                      maxHp: 960,
                      damaged: amount < 1 ? 2 : 0,
                      count: 18,
                    }
                  : undefined,
                shields: telemetry
                  ? [
                      {
                        sector: 1,
                        chargeHp: amount * 300,
                        capacityHp: 300,
                        powered: true,
                      },
                    ]
                  : undefined,
                grid: telemetry
                  ? { demandW: 376000, generationW: 480000, brownout: false }
                  : undefined,
                propellant: telemetry
                  ? { remainingL: amount * 1200, capacityL: 1200 }
                  : undefined,
                flight: telemetry
                  ? "Core powered"
                  : "Flight telemetry unavailable",
                cruiseAvailable: true,
                cruiseActive: false,
              },
            },
          );
        });
        add(34, (r) =>
          drawGroupPicker(ui, r, groupNumber, (n) => {
            groupNumber = n;
            change();
          }),
        );
        add(payloadHeight(cellWidth), (r) =>
          drawPayload(
            ui,
            r,
            { variant: payload, warhead },
            {
              warhead: (v) => {
                warhead = v;
                change();
              },
              payload: (v) => {
                payload = v;
                change();
              },
            },
          ),
        );
        add(rearmHeight(cellWidth), (r) =>
          drawShipRearm(
            ui,
            r,
            {
              shipId: "sample",
              bank: weaponGroup,
              left: weaponGroup === "guns" ? 250 : 4,
              spares: weaponGroup === "guns" ? 120 : 2,
              stationId: "depot",
              stationName: "Range depot",
              credits: 800n,
              price: 240,
              canTest: true,
              unlimited,
            },
            (intent) => {
              if (intent.source === "test") unlimited = intent.enabled;
              else
                message =
                  intent.source === "cargo"
                    ? "Sample reload from storage."
                    : "Sample purchase for 240 cr.";
              change();
            },
          ),
        );
        add(50, (r) => {
          (
            ["waypoint", "selection", "objective", "target", "airlock"] as const
          ).forEach((kind, i) =>
            drawMarker(
              ui,
              {
                kind,
                dx: 0,
                dy: 1,
                distance: 1320 * (i + 1),
                label: kind === "airlock" ? "Keystone" : undefined,
              },
              r.x + ((i + 0.5) * r.w) / 5,
              r.y + 19,
            ),
          );
        });
        // On-screen form: two scanned contacts, an unscanned one and a point.
        add(112, (r) => {
          (
            [
              ["target", { shield: 64, hull: 22 }, 46],
              ["selection", { shield: 100, hull: 83 }, 46],
              ["selection", undefined, 46],
              ["waypoint", undefined, 0],
            ] as const
          ).forEach(([kind, vitals, px], i) =>
            drawTargetReticle(
              ui,
              { kind, dx: 0, dy: 0, distance: 97 * (i + 1), vitals },
              {
                x: (r.x + ((i + 0.5) * r.w) / 4) / ui.width,
                y: (r.y + 52) / ui.height,
                size: px / ui.height,
              },
            ),
          );
        });
        add(87, (r) =>
          drawShipActions(
            ui,
            r,
            {
              flight: "Core powered",
              cruiseAvailable: true,
              cruiseActive: false,
              fire: {
                number: activeGroup,
                groups: Array.from({ length: 6 }, (_, i) => ({
                  number: i + 1,
                  guns: i === 0 ? 2 : 0,
                  missiles: i === 1 ? 1 : 0,
                })),
                active: {
                  count: activeGroup === 1 ? 2 : activeGroup === 2 ? 1 : 0,
                },
              },
              defense: {
                enabled: autoDefense,
                status: "Scanning",
                shotsLeft: 250,
                lastDamage: 0,
              },
            },
            {
              aim: weaponGroup === "guns" ? "In arc" : "Tracking",
              selectGroup: (group) => {
                activeGroup = activeGroup === group ? 0 : group;
                weaponGroup = group === 1 ? "guns" : "missiles";
                change();
              },
              defense: () => {
                autoDefense = !autoDefense;
                change();
              },
            },
          ),
        );
        add(150, (r) => {
          drawHudStatus(ui, r, {
            name: "Ada Vale",
            mode: "On foot",
            speed: telemetry ? 7.7 : undefined,
            heading: telemetry ? heading : undefined,
            health: telemetry
              ? { health: Math.round(amount * 100), maxHealth: 100 }
              : undefined,
          });
        });
        add(HELM_STATUS.h, (r) => {
          drawHudStatus(
            ui,
            { ...r, w: Math.min(r.w, HELM_STATUS.w) },
            {
              name: "Ada Vale",
              mode: "EVA",
              eva: {
                label: "Stabilised · 0.0 m/s",
                reserves: telemetry
                  ? {
                      oxygenLitres: { current: 81.1, max: 100 },
                      batteryKJ: { current: 104, max: 180 },
                      propellantKg: { current: 1.6, max: 10 },
                    }
                  : undefined,
              },
              health: telemetry ? { health: 96, maxHealth: 100 } : undefined,
            },
          );
        });
        add(150, (r) => {
          // Frozen sample deadlines keep review independent of wall time.
          const cycle = { endsMicros: 2400000n, cycleMicros: 3000000 };
          drawAirlockStatus(
            ui,
            { ...r, h: 46 },
            {
              phase: "Depressurising",
              warning: true,
              cycle,
              pressureKpa: telemetry ? 71.4 : undefined,
            },
            airlockCountdown(cycle, 0),
          );
          drawAirlockStatus(
            ui,
            { ...r, y: r.y + 52, h: 46 },
            {
              phase: "Vacuum",
              warning: true,
              pressureKpa: telemetry ? 0 : undefined,
              unsafe: telemetry,
            },
          );
          drawAirlockStatus(
            ui,
            { ...r, y: r.y + 104, h: 46 },
            {
              phase: "Pressurising",
              warning: true,
              cycle: { endsMicros: 0n },
            },
          );
        });
        add(206, (r) => {
          drawStationLiftPanel(
            ui,
            r,
            {
              liftId: "gallery",
              stops: [
                { deck: 1, name: "West lobby" },
                { deck: 2, name: "The Atrium" },
                { deck: 3, name: "Ring walk" },
              ],
              at: 3,
              phase: "open",
              to: 3,
              called: [liftDeck],
            },
            (deck) => {
              liftDeck = deck;
              change();
            },
          );
        });
        add(206, (r) => {
          for (const [i, notice] of (
            [
              { kind: "staff-only" },
              { kind: "locked" },
              { kind: "gate", reasons: ["weapon-drawn"] },
            ] as const
          ).entries())
            drawStationWayNotice(ui, { ...r, y: r.y + i * 66, h: 58 }, notice);
        });
        add(168, (r) => {
          ui.panel(r);
          drawGauge(
            ui,
            { x: r.x + 12, y: r.y + 10, w: 74, h: 74 },
            amount,
            1,
            palette.green,
          );
          drawReadout(
            ui,
            { x: r.x + 88, y: r.y + 32, w: r.w - 103, h: 30 },
            "Power",
            Math.round(400 * amount) + " kW",
          );
          ui.slider(
            "gallery-output",
            "Test output",
            amount,
            { x: r.x + 14, y: r.y + 93, w: r.w - 28, h: 54 },
            (v) => {
              amount = v;
              change();
            },
          );
        });
        add(168, (r) => {
          ui.panel(r);
          drawMasthead(ui, r.x + 14, r.y + 13, 29, r.w - 28);
          ui.select(
            "gallery-phase",
            "Stage",
            phases,
            phase,
            { x: r.x + 14, y: r.y + 61, w: r.w - 28, h: 36 },
            (v) => {
              phase = v;
              change();
            },
          );
          drawStages(
            ui,
            { x: r.x + 14, y: r.y + 115, w: r.w - 28, h: 6 },
            phases,
            phase,
          );
          ui.text("Loading stage", r.x + 14, r.y + 132, 13, palette.muted);
        });
        add(181, (r) => {
          ui.panel(r);
          ui.text("Crew vitals", r.x + 15, r.y + 12, 20);
          CHARACTER_PREVIEW.vitals.forEach((v, i) =>
            drawResourceMeter(
              ui,
              { x: r.x + 15, y: r.y + 46 + 34 * i, w: r.w - 30, h: 34 },
              { ...v, current: telemetry ? v.current : undefined },
            ),
          );
        });
        add(181, (r) => {
          ui.panel(r);
          ui.text("Status icons", r.x + 15, r.y + 12, 20);
          const rows = [
            ["heart", "shield", "bolt", "stamina", "scan"],
            ["repair", "gear", "medkit", "cargo", "dash"],
            ["flame", "radiation", "emp", "corrosion", "kinetic"],
          ] as const;
          rows.forEach((icons, row) =>
            icons.forEach((icon, i) => {
              const size = Math.min(30, (r.w - 30) / 5);
              const tone = [palette.blue, palette.green, palette.gold][row];
              drawHudIcon(
                ui,
                {
                  x: r.x + 15 + ((i + 0.5) * (r.w - 30)) / 5 - size / 2,
                  y: r.y + 47 + 44 * row,
                  w: size,
                  h: size,
                },
                icon,
                { color: tone, glow: true },
              );
            }),
          );
        });
        add(181, (r) => {
          ui.panel(r);
          ui.text("Ship telemetry", r.x + 15, r.y + 12, 20);
          ui.toggle(
            "gallery-telemetry",
            "Signal available",
            telemetry,
            { x: r.x + 15, y: r.y + 46, w: r.w - 30, h: 38 },
            (v) => {
              telemetry = v;
              change();
            },
          );
          drawGauge(
            ui,
            { x: r.x + 15, y: r.y + 100, w: 74, h: 74 },
            telemetry ? amount : undefined,
            1,
            palette.gold,
          );
          drawReadout(
            ui,
            { x: r.x + 95, y: r.y + 117, w: r.w - 110, h: 31 },
            "Reserve",
            telemetry ? Math.round(90 * amount) + " L" : "Unavailable",
          );
        });
        add(110, (r) => {
          ui.panel(r);
          drawBearing(ui, { x: r.x + 12, y: r.y + 13, w: 84, h: 84 }, heading);
          ui.text(
            "Relative bearing",
            r.x + 107,
            r.y + 16,
            16,
            palette.text,
            r.w - 118,
          );
          drawStepper(
            ui,
            "gallery-bearing",
            { x: r.x + 107, y: r.y + 49, w: r.w - 120, h: 38 },
            heading,
            -180,
            180,
            (v) => {
              heading = v;
              change();
            },
            { label: "bearing" },
          );
        });
        add(110, (r) => {
          ui.panel(r);
          const samples = [
            "aim",
            "contact",
            "candidate",
            "acquiring",
            "locked",
          ] as const;
          const step = (r.w - 12) / samples.length;
          ui.ctx.save();
          ui.ctx.textAlign = "center";
          samples.forEach((kind, i) => {
            const x = r.x + 6 + (i + 0.5) * step;
            drawReticle(ui, x, r.y + 42, Math.min(25, step * 0.34), kind);
            ui.text(
              kind.toUpperCase(),
              x,
              r.y + 80,
              12,
              reticleTone[kind],
              step - 2,
            );
          });
          ui.ctx.restore();
        });
        add(110, (r) => {
          drawImpact(
            ui,
            { ...r, y: r.y + 7, h: 39 },
            "−12  Computer core · 32/80",
            "hit",
          );
          drawImpact(
            ui,
            { ...r, y: r.y + 60, h: 39 },
            "No damage  ·  Shield",
            "absorbed",
          );
        });
        add(110, (r) => {
          ui.panel(r);
          ui.text("Navigation", r.x + 15, r.y + 14, 19, palette.text, r.w - 30);
          drawStepper(
            ui,
            "gallery-pager",
            { x: r.x + 14, y: r.y + 50, w: r.w - 28, h: 39 },
            reviewed,
            1,
            12,
            (v) => {
              reviewed = v;
              change();
            },
            { pages: true, label: "page" },
          );
        });
      } else if (galleryPages[page] === "Inventory") {
        add(124, (r) => {
          ui.panel(r);
          ui.text("Rack bays", r.x + 12, r.y + 9, 14, palette.blue, r.w - 24);
          const boxes = grid(
            { x: r.x + 8, y: r.y + 30, w: r.w - 16, h: 86 },
            3,
            3,
            2,
          );
          (["Occupied", "Fits", "Incompatible"] as const).forEach(
            (status, i) => {
              const box = boxes[i];
              drawCompartment(
                ui,
                box,
                i,
                i === 2 ? "long" : "compact",
                status,
                {
                  slot: {
                    slotId: "gallery-bay-" + i,
                    x: 0,
                    y: 0,
                    width: 2,
                    height: 2,
                  },
                  stock: i
                    ? undefined
                    : {
                        id: "gallery-bay-scanner",
                        definitionId: "scanner",
                        containerId: "",
                        x: 0,
                        y: 0,
                        rotated: false,
                        equipmentSlot: "",
                      },
                  dim: false,
                },
              );
              if (i === 0)
                drawInventoryIcon(
                  ui,
                  inventoryDefinition("scanner"),
                  compartmentInterior(box),
                );
            },
          );
        });
        add(151, (r) => {
          ui.panel(r);
          ui.text(
            "Arrow keys or D-pad to move",
            r.x + 12,
            r.y + 10,
            14,
            palette.blue,
            r.w - 24,
          );
          const boxes = grid(
            { x: r.x + 12, y: r.y + 34, w: r.w - 24, h: 102 },
            3,
            6,
            2,
          );
          const slots = ["medkit", "", "power-cell", "", "scanner", ""];
          const cells = slots.flatMap((id, i) =>
            id ? [{ id: "gallery-grid-" + id, ...boxes[i] }] : [],
          );
          const navigation = itemNavigation(
            ui,
            () => cells,
            (target) => {
              ui.focus = target.id;
              change();
            },
          );
          slots.forEach((id, i) => {
            const box = boxes[i];
            const hit = "gallery-grid-" + id;
            if (!id) return drawSlotWell(ui, box);
            drawSlot(ui, box, {
              hovered: ui.hover === hit,
            });
            const d = inventoryDefinition(id);
            drawInventoryIcon(ui, d, {
              x: box.x + 5,
              y: box.y + 5,
              w: box.w - 10,
              h: box.h - 10,
            });
            if (ui.focus === hit) drawGridFocus(ui, box);
            ui.hits.push({
              id: hit,
              rect: box,
              label: d.name,
              grid: navigation,
              action: () => {
                message = d.name + " selected in the sample grid.";
                change();
              },
            });
          });
        });
        add(100, (r) => {
          ui.panel(r);
          const rarities = Object.keys(ITEM_RARITY_PALETTES) as ItemRarity[];
          grid(
            { x: r.x + 10, y: r.y + 33, w: r.w - 20, h: 55 },
            rarities.length,
            rarities.length,
            8,
          ).forEach((box, i) => {
            const rarity = rarities[i];
            drawText(ui, ITEM_RARITY_PALETTES[rarity].label, box.x, r.y + 9, {
              size: 14,
              color: ITEM_RARITY_PALETTES[rarity].edge,
              width: box.w + 4,
            });
            drawSlot(ui, box, { rarity });
            drawInventoryIcon(ui, inventoryDefinition("carbine"), {
              x: box.x + 4,
              y: box.y + 4,
              w: box.w - 8,
              h: box.h - 8,
            });
          });
        });
        add(100, (r) => {
          ui.panel(r);
          const boxes = grid(
            { x: r.x + 10, y: r.y + 33, w: r.w - 20, h: 55 },
            4,
            4,
            8,
          );
          const d = inventoryDefinition("medkit");
          ["Occupied", "Fits", "Blocked", "Equip"].forEach((label, i) => {
            const box = boxes[i];
            ui.text(label, box.x, r.y + 9, 14, palette.text, box.w);
            if (i === 3) drawSlot(ui, box, { compatible: true });
            else drawSlot(ui, box);
            drawInventoryIcon(ui, d, {
              x: box.x + 4,
              y: box.y + 4,
              w: box.w - 8,
              h: box.h - 8,
            });
            if (i === 1 || i === 2) drawPlacementTarget(ui, box, i === 1);
          });
        });
        add(92, (r) => {
          ui.panel(r);
          ui.text("Ammunition", r.x + 10, r.y + 9, 14, palette.text, r.w - 20);
          const boxes = grid(
            { x: r.x + 10, y: r.y + 32, w: r.w - 20, h: 50 },
            AMMO_ITEM_IDS.length,
            AMMO_ITEM_IDS.length,
            4,
          );
          AMMO_ITEM_IDS.forEach((id, i) =>
            drawInventoryIcon(ui, inventoryDefinition(id), boxes[i]),
          );
        });
        if (cellWidth >= 248)
          add(87, (r) =>
            drawActionBar(
              ui,
              { ...r, w: Math.min(r.w, 710) },
              {
                entries: [],
                quick: ["medkit", "power-cell"].map((id) => ({
                  id,
                  definition: inventoryDefinition(id),
                  equipped: false,
                })),
                pending: false,
                assign: false,
                icon: drawInventoryIcon,
                activate: example,
                clear: example,
                activateQuick: example,
              },
            ),
          );
        if (cellWidth >= 280) {
          const card = itemCard(
            ui,
            inventoryDefinition("power-cell"),
            Math.min(ITEM_CARD_WIDTH, cellWidth),
            { icon: drawInventoryIcon, quantity: 3 },
          );
          add(card.height, (r) => {
            const box = { ...r, w: Math.min(ITEM_CARD_WIDTH, r.w) };
            ui.panel(box, true);
            card.draw(box);
          });
          const roll = rollItem("gallery", "carbine", 34, "crafted", "epic")!;
          const rolled = itemCard(
            ui,
            inventoryDefinition("carbine"),
            Math.min(ITEM_CARD_WIDTH, cellWidth),
            {
              icon: drawInventoryIcon,
              roll: { ...roll, makerName: "Kit" },
              weapon: rolledWeapon(LAB_WEAPONS.carbine!, roll),
            },
          );
          add(rolled.height, (r) => {
            const box = { ...r, w: Math.min(ITEM_CARD_WIDTH, r.w) };
            ui.panel(box, true);
            rolled.draw(box);
          });
        }
        add(86, (r) => {
          ui.panel(r);
          ui.text(
            helmetOn ? "Helmet equipped" : "EVA suit locker",
            r.x + 10,
            r.y + 9,
            15,
            palette.text,
            r.w - 20,
          );
          ui.button(
            "gallery-inspect",
            "Inspect helmet",
            { ...r, x: r.x + 10, y: r.y + 34, w: r.w - 20, h: 38 },
            () => {
              inspect = true;
              change();
            },
          );
        });
        add(gearRowHeight(ui, cellWidth), (r) =>
          drawGearRow(
            ui,
            r,
            {
              id: "gallery",
              definition: inventoryDefinition("wardrobe-suit-helmet"),
              source: "EVA suit locker",
              stored: true,
            },
            drawInventoryIcon,
            () => {
              helmetOn = true;
              change();
            },
            helmetOn,
          ),
        );
        const samples = [
          { name: "Survey scanner", group: "Tools" },
          { name: "Wrench", group: "Tools" },
          { name: "Medkit", group: "Supplies" },
        ];
        const results = samples.filter((s) =>
          s.name.toLowerCase().includes(query.toLowerCase()),
        );
        add(184, (r) => {
          drawCountTabs(
            ui,
            "gallery-filter",
            { ...r, h: 48 },
            [
              { label: "All", glyph: "grid", count: results.length },
              {
                label: "Tools",
                glyph: "repair",
                count: results.filter((s) => s.group === "Tools").length,
              },
              {
                label: "Supplies",
                glyph: "medkit",
                count: results.filter((s) => s.group === "Supplies").length,
              },
            ],
            tab,
            (value) => {
              tab = value;
              change();
            },
          );
          drawSearchField(
            ui,
            "gallery-search",
            "Search items",
            query,
            { ...r, y: r.y + 56, h: 32 },
            (value) => {
              query = value;
              change();
            },
          );
          const matches = results
            .filter((s) => tab === "All" || s.group === tab)
            .sort((a, b) =>
              order === "Name"
                ? a.name.localeCompare(b.name)
                : a.group.localeCompare(b.group),
            );
          if (!matches.length)
            ui.text(
              "No matching items",
              r.x,
              r.y + 100,
              14,
              palette.muted,
              r.w,
            );
          matches.forEach((s, i) =>
            ui.text(s.name, r.x, r.y + 100 + 24 * i, 15, palette.text, r.w),
          );
        });
        add(98, (r) => {
          drawCapacity(ui, { ...r, h: 30 }, "Slots", 14, 32);
          drawCapacity(
            ui,
            { ...r, y: r.y + 48, h: 30 },
            "Carry",
            29,
            32,
            " kg",
          );
        });
        add(80, (r) => {
          ui.text("Sort matching items", r.x, r.y, 14, palette.muted);
          ui.select(
            "gallery-sort",
            "Order",
            ["Name", "Type"],
            order,
            { ...r, y: r.y + 25, h: 37 },
            (v) => {
              order = v;
              change();
            },
          );
        });
        add(150, (r) => {
          ui.panel(r);
          ui.text("Stacks", r.x + 10, r.y + 12, 18, palette.text, r.w - 126);
          drawServiceAction(
            ui,
            "gallery-operations",
            "Inventory operations",
            { x: r.x + r.w - 115, y: r.y + 8, w: 105, h: 28 },
            example,
            { compactLabel: "Operations" },
          );
          const q = Number(sampleQuantity);
          const valid = q >= 1 && q <= 11 && Number.isInteger(q);
          [valid ? 12 - q : 12, valid ? q : 0].forEach((n, i) => {
            if (!n) return;
            const box = { x: r.x + 10 + i * 52, y: r.y + 47, w: 45, h: 45 };
            ui.ctx.fillStyle = palette.well;
            ui.ctx.fillRect(box.x, box.y, box.w, box.h);
            drawHudIcon(
              ui,
              { x: box.x + 6, y: box.y + 5, w: 30, h: 30 },
              "cargo",
              { color: palette.blue },
            );
            drawStackBadge(ui, box, n);
          });
          ui.text(
            valid ? "Split quantity" : "Enter 1–11",
            r.x + 118,
            r.y + 59,
            14,
            valid ? palette.muted : palette.gold,
            r.w - 126,
          );
          const update = (value: string) => {
            sampleQuantity = value;
            change();
          };
          drawStepper(
            ui,
            "gallery-split",
            { x: r.x + 10, y: r.y + 104, w: r.w - 20, h: 35 },
            q,
            1,
            11,
            (n) => update(String(n)),
            {
              label: "Split quantity",
              input: { value: sampleQuantity, change: update, maxLength: 2 },
            },
          );
        });
      } else if (galleryPages[page] === "Media & Focus") {
        add(116, (r) => {
          drawCrewPreview(
            ui,
            { ...r, h: 104 },
            {
              status: mediaSample,
              alt: "Suit helmet",
              statusLabel:
                mediaSample === "pending"
                  ? "Loading character…"
                  : "Character preview unavailable",
              draw: (target, box) => {
                const size = Math.min(box.w, box.h);
                drawInventoryIcon(
                  target,
                  inventoryDefinition("wardrobe-suit-helmet")!,
                  {
                    x: box.x + (box.w - size) / 2,
                    y: box.y + (box.h - size) / 2,
                    w: size,
                    h: size,
                  },
                );
              },
            },
            true,
          );
        });
        const previewHook: GlassMediaSource = {
          status: mediaSample,
          alt: "Modular hull silhouette preview",
          fallback: mediaSample === "error" ? "!" : "—",
          statusLabel:
            mediaSample === "pending"
              ? "Loading"
              : mediaSample === "error"
                ? "Unavailable"
                : undefined,
          draw: (targetUi, rect, ctx) => {
            const c = targetUi.ctx;
            c.fillStyle = uiTheme.colors.input;
            c.fillRect(rect.x, rect.y, rect.w, rect.h);
            const cx = rect.x + rect.w / 2;
            const cy = rect.y + rect.h / 2;
            const rx = Math.max(6, rect.w * 0.34);
            const ry = Math.max(6, rect.h * 0.3);
            c.strokeStyle = ctx.tone;
            c.lineWidth = 2;
            c.beginPath();
            c.moveTo(cx, cy - ry);
            c.lineTo(cx + rx, cy + ry * 0.65);
            c.lineTo(cx, cy + ry * 0.25);
            c.lineTo(cx - rx, cy + ry * 0.65);
            c.closePath();
            c.stroke();
          },
        };
        add(156, (r) => {
          drawGlassMediaFrame(
            ui,
            { x: r.x, y: r.y, w: r.w, h: 112 },
            previewHook,
            {
              title: "Preview hook",
              badge: mediaSample.toUpperCase(),
              strong: true,
              phase: 1,
            },
          );
          const states: readonly GlassMediaStatus[] = [
            "ready",
            "pending",
            "error",
            "empty",
          ];
          const buttons = grid(
            { x: r.x, y: r.y + 118, w: r.w, h: 32 },
            4,
            4,
            4,
          );
          states.forEach((status, i) => {
            ui.button(
              `gallery-media-${status}`,
              status[0].toUpperCase() + status.slice(1),
              buttons[i],
              () => {
                mediaSample = status;
                message = `Preview media state: ${status}.`;
                change();
              },
              { variant: "ghost", selected: mediaSample === status },
            );
          });
        });
        add(156, (r) => {
          ui.panel(r);
          ui.text(
            "Accessible tab bar & icon hooks",
            r.x + 10,
            r.y + 10,
            14,
            palette.muted,
            r.w - 20,
          );
          drawGlassTabBar(
            ui,
            "gallery-glass-tab",
            { x: r.x + 10, y: r.y + 34, w: r.w - 20, h: 36 },
            [
              {
                id: "overview",
                label: "Overview",
                compactLabel: "Info",
                icon: {
                  draw: (u, box, c) =>
                    drawHudIcon(u, box, "scan", { color: c.tone }),
                },
              },
              {
                id: "loadout",
                label: "Loadout",
                compactLabel: "Gear",
                icon: {
                  draw: (u, box, c) =>
                    drawHudIcon(u, box, "gear", { color: c.tone }),
                },
              },
              {
                id: "locked",
                label: "Locked",
                compactLabel: "Lock",
                disabled: true,
                icon: { status: "error", fallback: "!" },
              },
            ],
            glassTab,
            (next) => {
              glassTab = next;
              message = `Glass tab selected: ${next}.`;
              change();
            },
          );
          ui.button(
            "gallery-icon-action",
            "Icon button",
            { x: r.x + 10, y: r.y + 80, w: Math.min(r.w - 20, 176), h: 34 },
            example,
            {
              variant: "secondary",
              icon: {
                draw: (u, box, c) =>
                  drawHudIcon(u, box, "shield", { color: c.tone }),
              },
            },
          );
          ui.button(
            "gallery-icon-disabled",
            "Disabled",
            { x: r.x + 10, y: r.y + 118, w: Math.min(r.w - 20, 176), h: 30 },
            example,
            {
              variant: "ghost",
              disabled: true,
              icon: { status: "pending", statusLabel: "Wait" },
            },
          );
        });
        add(156, (r) => {
          const cards = grid(r, 2, 4, 8);
          const cardSpecs: {
            id: string;
            title: string;
            subtitle: string;
            badge?: string;
            disabled?: boolean;
            pending?: boolean;
            media: GlassMediaSource;
          }[] = [
            {
              id: "gallery-card-ready",
              title: "Ready preview",
              subtitle: "Hook + focus ring",
              badge: "OK",
              media: {
                draw: (u, box, c) =>
                  drawHudIcon(u, box, "bolt", { color: c.tone }),
              },
            },
            {
              id: "gallery-card-pending",
              title: "Pending asset",
              subtitle: "Loading state",
              pending: true,
              media: { status: "pending", statusLabel: "Loading" },
            },
            {
              id: "gallery-card-error",
              title: "Missing asset",
              subtitle: "Safe fallback",
              media: { status: "error", fallback: "!", statusLabel: "Error" },
            },
            {
              id: "gallery-card-disabled",
              title: "Locked slot",
              subtitle: "Focus skipped",
              disabled: true,
              media: { status: "empty", fallback: "—" },
            },
          ];
          const focusItems: GlassFocusItem[] = cardSpecs.map((spec, idx) => ({
            id: spec.id,
            rect: cards[idx],
            disabled: spec.disabled || spec.pending,
            label: spec.title,
          }));
          const ring = createGlassFocusRing(
            ui,
            () => focusItems,
            (target) => {
              message = `Focused card: ${target.label ?? target.id}.`;
              change();
            },
            { orientation: "grid" },
          );
          cardSpecs.forEach((spec, idx) => {
            drawGlassCard(ui, spec.id, cards[idx], {
              title: spec.title,
              subtitle: spec.subtitle,
              badge: spec.badge,
              disabled: spec.disabled,
              pending: spec.pending,
              selected: selectedCard === spec.id,
              media: spec.media,
              grid: ring,
              phase: 1,
              onActivate: () => {
                selectedCard = spec.id;
                message = `Activated ${spec.title}.`;
                change();
              },
            });
          });
        });
        add(72, (r) =>
          drawServiceChoice(
            ui,
            { ...r, h: 64 },
            {
              id: "gallery-service-choice",
              text: "Federation freight case",
              detail: "1 × 0.5 × 0.5 m  ·  6 slots",
              badge: "0.5 SCU",
              thumbnail:
                "/assets/ship-objects/freight-r001/cargo-crate-half.png",
              thumbnailPaint: {
                mask: "/assets/ship-objects/freight-r001/cargo-crate-half.mask.png",
                key: freightPaintKey("federation"),
                weights: freightPaintWeights,
              },
              media: mediaSample === "ready" ? undefined : previewHook,
              run: () => {
                mediaSample = mediaSample === "ready" ? "pending" : "ready";
                change();
              },
            },
          ),
        );
        add(72, (r) =>
          drawServiceChoice(
            ui,
            { ...r, h: 64 },
            {
              id: "gallery-item-choice",
              text: inventoryDefinition("carbine")!.name,
              detail: "An item with its own picture",
              badge: "Take",
              icon: (ui, r) =>
                drawInventoryIcon(ui, inventoryDefinition("carbine")!, r),
              run: change,
            },
          ),
        );
        add(496, (r) => {
          const view = paintViewport(r, controlHeight(ui));
          const size = Math.min(view.w, view.h);
          drawInventoryIcon(
            ui,
            inventoryDefinition("wardrobe-suit-helmet")!,
            {
              x: view.x + (view.w - size) / 2,
              y: view.y + (view.h - size) / 2,
              w: size,
              h: size,
            },
            paint,
          );
          drawPaint(ui, r, paint, (patch) => {
            paint = { ...paint, ...patch };
            ui.invalidate();
          });
        });
        add(298, (r) => {
          picker.draw(ui, r, draft, (patch) => {
            draft = { ...draft, ...patch };
            ui.invalidate();
          });
        });
      } else {
        for (const [label, color] of [
          ["Information", palette.blue],
          ["Success", palette.green],
          ["Warning", palette.gold],
          ["Error", palette.red],
        ])
          add(94, (r) => {
            ui.panel(r);
            ui.text(label, r.x + 12, r.y + 12, 20, color);
            ui.text(
              "Label reinforces the status colour",
              r.x + 12,
              r.y + 46,
              14,
              palette.muted,
              r.w - 24,
            );
          });
        add(72, (r) => {
          ui.text("Example progress", r.x, r.y, 14, palette.muted);
          ui.bar({ ...r, y: r.y + 28, h: 14 }, amount);
          ui.text(`${Math.round(amount * 100)}%`, r.x, r.y + 50, 14);
        });
      }
      maximumScroll = Math.max(
        0,
        heights.reduce((sum, h) => sum + h + gap, 0) - gap - content.h,
      );
      scrollY = Math.min(scrollY, maximumScroll);
      // Clip visual and hit rectangles together; offscreen controls are not Tab targets.
      const firstHit = ui.hits.length;
      ui.ctx.save();
      ui.ctx.beginPath();
      ui.ctx.rect(content.x, content.y, content.w, content.h);
      ui.ctx.clip();
      controls.forEach((draw) => draw());
      ui.ctx.restore();
      ui.hits = ui.hits.flatMap((hit, i) => {
        if (i < firstHit) return [hit];
        const x = Math.max(hit.rect.x, content.x),
          y = Math.max(hit.rect.y, content.y);
        const right = Math.min(hit.rect.x + hit.rect.w, content.x + content.w);
        const bottom = Math.min(hit.rect.y + hit.rect.h, content.y + content.h);
        return right > x && bottom > y
          ? [{ ...hit, rect: { x, y, w: right - x, h: bottom - y } }]
          : [];
      });
      if (chairMenu && galleryPages[page] === "Ship HUD") {
        const dismiss = () => {
          chairMenu = undefined;
          change();
        };
        drawObjectActions(
          ui,
          {
            placementId: "gallery-seat",
            name: "Crew seat",
            category: "Seat",
            stats: [],
            actions: [
              {
                id: sitting ? "stand" : "sit",
                label: sitting ? "Stand up" : "Sit down",
                enabled: true,
              },
            ],
          },
          chairMenu,
          false,
          {
            action: () => {
              sitting = !sitting;
              dismiss();
            },
            close: dismiss,
            inspect: dismiss,
          },
        );
      }
      ui.text(
        message,
        content.x,
        frame.y + frame.h - 35,
        13,
        uiTheme.colors.textSecondary,
        Math.max(0, content.w - 124),
      );
      ui.button(
        "gallery-back",
        "Back",
        {
          x: frame.x + frame.w - 120,
          y: frame.y + frame.h - 43,
          w: 100,
          h: 32,
        },
        close,
        { variant: "ghost" },
      );
      if (maximumScroll > 0)
        ui.text(
          "Scroll for more",
          frame.x + frame.w - 116,
          frame.y + frame.h - 58,
          13,
          palette.blue,
          100,
        );
      if (inspect) {
        const trigger = ui.hits.find((h) => h.id === "gallery-inspect");
        if (!trigger) inspect = false;
        else
          drawItemActions(ui, {
            anchor: trigger.rect,
            title: "Suit helmet",
            entries: [
              {
                id: "gallery-equip",
                label: helmetOn ? "Unequip" : "Equip",
                icon: helmetOn ? "backpack" : "user-check",
                action: () => {
                  helmetOn = !helmetOn;
                },
              },
            ],
            close: () => {
              inspect = false;
              ui.focus = trigger.id;
              change();
            },
          });
      }
      return true;
    },
  };
}

/** Run the same interactive specimens without a game connection. */
export function mountComponentGallery(
  canvas: HTMLCanvasElement,
  close: () => void,
) {
  const ui = new CanvasUI(canvas, undefined, {
    label: "Interface gallery",
    scopedInput: true,
  });
  const gallery = createComponentGallery(ui, close);
  const resize = () => {
    ui.scale = 1;
    ui.invalidate();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  ui.scroll = gallery.scroll;
  ui.escape = gallery.close;
  ui.draw = gallery.draw;
  canvas.tabIndex = 0;
  canvas.focus({ preventScroll: true });
  resize();
  gallery.open();
  return () => {
    observer.disconnect();
    ui.dispose();
  };
}
