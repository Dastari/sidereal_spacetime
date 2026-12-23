/** Developer mode on a small made-up world. Nothing here reaches the game. */
import type { PropertyGroup } from "../kit/data/property-grid";
import type { TreeItem } from "../kit/data/tree";
import { drawSpecimens, type KitPage } from "../kit/gallery-page";
import { iconPainter } from "../kit/display/icon";
import { DEVELOPER_BAR, drawDeveloperBar } from "./bar";
import { createDeveloperInspector } from "./inspector";
import { drawDeveloperMarkers } from "./markers";
import { createDeveloperOutliner } from "./outliner";

const SHIPS = ["Wren 12", "Heron 01", "Pack Mule 07"];
const NODES: readonly TreeItem[] = [
  {
    id: "stations",
    label: "Stations",
    icon: iconPainter("station"),
    badge: { label: "1" },
    children: [{ id: "keystone", label: "Keystone", detail: "Station" }],
  },
  {
    id: "ships",
    label: "Ships",
    icon: iconPainter("freighter"),
    badge: { label: String(SHIPS.length) },
    children: SHIPS.map((label) => ({ id: label, label, detail: "Ship" })),
  },
];
const VALUES: readonly PropertyGroup[] = [
  {
    id: "place",
    title: "Place",
    fields: [
      { id: "x", label: "X", kind: "fact", value: "412 300 m" },
      { id: "y", label: "Y", kind: "fact", value: "-88 140 m" },
      { id: "heading", label: "Heading", kind: "fact", value: "12.4°" },
    ],
  },
  {
    id: "power",
    title: "Power",
    fields: [
      { id: "load", label: "Load", kind: "level", value: 0.64, text: "6.4 MW" },
    ],
  },
];
const nothing = () => {};

const parts: KitPage = {
  id: "parts",
  title: "Developer mode",
  create(ui) {
    let selected: string | undefined = "Wren 12",
      did = "Move Wren 12";
    const outliner = createDeveloperOutliner(ui, "sample-world", {
      expanded: ["stations", "ships"],
    });
    const inspector = createDeveloperInspector(ui, "sample-inspector");
    const select = (id?: string) => {
      selected = id;
      ui.invalidate();
    };
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Bar",
            height: DEVELOPER_BAR,
            wide: true,
            draw: (r) =>
              drawDeveloperBar(ui, r, {
                workspaces: [
                  { id: "world", label: "World", icon: iconPainter("globe") },
                ],
                workspace: "world",
                openWorkspace: nothing,
                world: { label: "SAMPLE WORLD", tone: "warning" },
                access: "You can look and change",
                search: nothing,
                history: {
                  undo: did
                    ? {
                        label: did,
                        run: () => {
                          did = "";
                          ui.invalidate();
                        },
                      }
                    : undefined,
                },
                leave: nothing,
              }),
          },
          {
            label: "World list",
            height: 380,
            draw: (r) =>
              outliner.draw(r, {
                nodes: NODES,
                total: 1 + SHIPS.length,
                selected,
                select,
                goTo: select,
              }),
          },
          {
            label: "Inspector",
            height: 380,
            draw: (r) => {
              if (!selected) return;
              inspector.draw(r, {
                subject: {
                  id: selected,
                  name: selected,
                  kind: selected === "keystone" ? "Station" : "Ship",
                  icon: selected === "keystone" ? "station" : "freighter",
                },
                tools: [
                  {
                    id: "go",
                    label: "Go to",
                    icon: iconPainter("target-lock"),
                    text: true,
                    action: nothing,
                  },
                ],
                pages: [
                  { id: "main", label: "Main", groups: VALUES },
                  {
                    id: "log",
                    label: "Records",
                    status: { kind: "loading", label: "Reading the values" },
                  },
                ],
                close: () => select(undefined),
              });
            },
          },
          {
            label: "Names over the world",
            height: 200,
            draw: (r) =>
              drawDeveloperMarkers(
                ui,
                SHIPS.map((label, i) => ({
                  id: label,
                  label,
                  x: r.x + r.w * (0.2 + i * 0.3),
                  y: r.y + 100 + (i % 2) * 40,
                  size: 22,
                  state:
                    label === selected
                      ? ("selected" as const)
                      : i === 2
                        ? ("hovered" as const)
                        : undefined,
                })),
              ),
          },
        ],
        360,
      );
  },
};
export const pages: readonly KitPage[] = [parts];
