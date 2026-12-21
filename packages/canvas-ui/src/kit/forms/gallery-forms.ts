import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import { drawSpecimens, type KitPage } from "../gallery-page";
import { createFileDrop, type DroppedFile } from "./file-drop";
import {
  createForm,
  drawErrorSummary,
  drawFormActions,
  drawFormSection,
  layoutFields,
} from "./form";
import { sampleValues } from "./gallery-fields";
import {
  drawCoordinatesField,
  drawCreditsField,
  drawDistanceField,
  drawDurationField,
  drawNumberField,
  drawPercentField,
  type Position,
} from "./number-fields";
import { createOnScreenKeyboard } from "./on-screen-keyboard";
import { formatNumber, isValue, parseEmail } from "./parse";
import {
  bindingConflicts,
  drawFindBar,
  drawKeybindField,
  drawKeyHint,
  drawSettingRow,
  findMatches,
} from "./settings";
import { createTagField } from "./tag-field";
import {
  drawCopyField,
  drawEmailField,
  drawPasswordField,
  drawTextArea,
  drawTextField,
} from "./text-fields";

const answer = <T>(value: T, ms = 700) =>
  new Promise<T>((done) => setTimeout(() => done(value), ms));

/** A panel that fits its content. The height settles after one paint. */
function createCards(ui: CanvasUI) {
  const heights = new Map<string, number>();
  return (
    key: string,
    r: { x: number; y: number; w: number },
    title: string,
    draw: (content: { x: number; y: number; w: number }) => number,
  ) => {
    const pad = r.w < 420 ? 12 : 18;
    const known = heights.get(key) ?? 200;
    ui.panel({ ...r, h: known }, true);
    ui.text(title, r.x + pad, r.y + 14, 19, palette.text, r.w - pad * 2);
    const used =
      48 + draw({ x: r.x + pad, y: r.y + 48, w: r.w - pad * 2 }) + pad;
    if (used !== known) {
      heights.set(key, used);
      ui.invalidate();
    }
    return used;
  };
}

const log = [
  "14:02  Docked at Kestrel Yard, bay two",
  "14:09  Fuel line pressure low, bay crew called",
  "14:31  Fuel line replaced, 1,240 cr",
  "15:05  Left the bay, tender alongside",
  "15:48  Water ice sold at the outer marker",
];
const drawLog = (
  ui: CanvasUI,
  r: Rect,
  matches: ReturnType<typeof findMatches>,
  current: number,
) => {
  const font = canvasFont(14);
  log.forEach((line, i) => {
    const y = r.y + i * 22;
    matches.forEach((m, at) => {
      if (m.line !== i) return;
      const x = r.x + ui.measureWidth(font, line.slice(0, m.start));
      const w = ui.measureWidth(font, line.slice(m.start, m.end));
      ui.ctx.save();
      ui.ctx.globalAlpha = at === current ? 0.55 : 0.22;
      ui.ctx.fillStyle = palette.blue;
      ui.ctx.fillRect(x - 1, y - 2, w + 2, 19);
      ui.ctx.restore();
    });
    ui.text(line, r.x, y, 14, palette.muted, r.w);
  });
};

export const formPages: readonly KitPage[] = [
  {
    id: "parts",
    title: "Form parts",
    create: (ui) => {
      const sample = sampleValues(ui);
      const nothing = () => {};
      return ({ area }) =>
        drawSpecimens(
          ui,
          area,
          [
            {
              label: "Section with fields in columns",
              // One, two or three columns of fields.
              height: area.w < 456 ? 335 : area.w < 692 ? 250 : 155,
              wide: true,
              draw: (r) =>
                drawFormSection(
                  ui,
                  { ...r, w: Math.min(r.w, 760) },
                  {
                    title: "Docking",
                    aside: "Applies to every station",
                    description:
                      "Used when the ship docks without a pilot at the helm.",
                  },
                  (content) =>
                    layoutFields(content, [
                      (c) =>
                        drawDistanceField(ui, "pt-hold", c, {
                          label: "Hold distance",
                          ...sample<number | null>("hold", 400),
                        }),
                      (c) =>
                        drawNumberField(ui, "pt-speed", c, {
                          label: "Approach speed",
                          unit: "m/s",
                          min: 1,
                          max: 40,
                          ...sample<number | null>("speed", 12),
                        }),
                      (c) =>
                        drawDurationField(ui, "pt-wait", c, {
                          label: "Longest wait",
                          ...sample<number | null>("wait", 1200),
                        }),
                    ]),
                ),
            },
            {
              label: "What needs a change",
              height: 118,
              draw: (r) =>
                drawErrorSummary(ui, "pt-summary", r, {
                  title: "2 fields need a change",
                  items: [
                    {
                      label: "Vessel name",
                      message: "Use at least 3 characters",
                      go: nothing,
                    },
                    {
                      label: "Hold distance",
                      message: "Enter 100 m or more",
                      go: nothing,
                    },
                  ],
                }),
            },
            {
              label: "A refusal from the server",
              height: 118,
              draw: (r) =>
                drawErrorSummary(ui, "pt-refusal", r, {
                  title:
                    "The yard is closed to new contracts until the inspection ends",
                  items: [],
                }),
            },
            ...(
              [
                ["Unsaved changes", { note: "3 changes" }],
                ["Nothing to save", { off: true }],
                ["Sending", { note: "Sending", pending: true }],
                ["Accepted", { note: "Saved", tone: "success", off: true }],
                ["Refused", { note: "Not sent", tone: "danger" }],
              ] as const
            ).map(([label, state]) => ({
              label,
              height: 66,
              draw: (r: Rect) => {
                const { note, pending, tone, off } = state as {
                  note?: string;
                  pending?: boolean;
                  tone?: "success" | "danger";
                  off?: boolean;
                };
                drawFormActions(ui, `pt-${label}`, r, {
                  note,
                  tone,
                  pending,
                  submit: {
                    label: "Save",
                    run: nothing,
                    disabled: off,
                    pending,
                  },
                  reset: {
                    label: "Undo",
                    run: nothing,
                    disabled: off || pending,
                  },
                });
              },
            })),
          ],
          330,
        );
    },
  },
  {
    id: "entry",
    title: "Settings, keys and files",
    create: (ui) => {
      const sample = sampleValues(ui);
      const keyboard = createOnScreenKeyboard(ui);
      keyboard.attach();
      const drop = createFileDrop(ui, "en-drop");
      const full = createFileDrop(ui, "en-files");
      const defaults: Record<string, string | null> = {
        "Dock or undock": "KeyG",
        "Open the map": "KeyM",
        "Fire primary": "MouseLeft",
        "Zoom in": "WheelUp",
        "Push to talk": null,
      };
      let count = 0;
      return ({ area }) => {
        const files = sample<DroppedFile[]>("files", []);
        const held = sample<DroppedFile[]>("held", [
          {
            id: "a",
            name: "wren-longhaul.blueprint",
            size: 48200,
            note: "142 parts, needs 2 more engines",
          },
          {
            id: "b",
            name: "kestrel-tender.blueprint",
            size: 91400,
            state: "loading",
            progress: 0.6,
          },
          {
            id: "c",
            name: "old-hauler.blueprint",
            size: 12800,
            state: "failed",
            note: "Made with an older shipyard",
          },
        ]);
        const query = sample("query", "bay");
        const current = sample("current", 0);
        const matches = findMatches(log, query.value);
        const keys = sample("keys", {
          ...defaults,
          "Open the map": "KeyG",
        } as Record<string, string | null>);
        const shared = bindingConflicts(
          Object.fromEntries(
            Object.entries(keys.value).map(([action, key]) => [action, [key]]),
          ),
        );
        const used = drawSpecimens(
          ui,
          area,
          [
            {
              label: "Setting rows",
              height: 268,
              draw: (r) => {
                const shake = sample("shake", 0.35);
                const name = sample("beacon", "SHEPHERD");
                let y = r.y;
                y += drawSettingRow(
                  ui,
                  "en-shake",
                  { ...r, y },
                  {
                    label: "Camera shake",
                    description: "View movement when the hull is hit",
                    controlWidth: 170,
                    reset:
                      shake.value === 1 ? undefined : () => shake.change(1),
                    control: (box) =>
                      drawPercentField(ui, "en-shake-value", box, {
                        label: "Camera shake",
                        layout: "bare",
                        step: 0.05,
                        value: shake.value,
                        change: (v) => shake.change(v ?? 0),
                      }),
                  },
                );
                y += drawSettingRow(
                  ui,
                  "en-name",
                  { ...r, y },
                  {
                    label: "Beacon name",
                    controlWidth: 170,
                    control: (box) =>
                      drawTextField(ui, "en-name-value", box, {
                        label: "Beacon name",
                        layout: "bare",
                        ...name,
                      }),
                  },
                );
                drawSettingRow(
                  ui,
                  "en-auto",
                  { ...r, y },
                  {
                    label: "Docking computer",
                    blocked: "Needs an installed AI module",
                    controlWidth: 170,
                    control: (box) =>
                      drawTextField(ui, "en-auto-value", box, {
                        label: "Docking computer",
                        layout: "bare",
                        disabled: true,
                        value: "Off",
                        change: () => {},
                      }),
                  },
                );
              },
            },
            {
              label: "Rebinding, one key used twice",
              height: 268,
              draw: (r) => {
                Object.keys(defaults).forEach((action, i) => {
                  const others = shared.get(action);
                  const h = 52;
                  const at = { x: r.x, y: r.y + i * h, w: r.w };
                  ui.text(action, at.x, at.y + 11, 15, palette.text, r.w - 200);
                  if (others)
                    ui.text(
                      `Also ${others[0].toLowerCase()}`,
                      at.x,
                      at.y + 30,
                      13,
                      palette.gold,
                      r.w - 200,
                    );
                  drawKeybindField(
                    ui,
                    `en-key-${i}`,
                    { ...at, x: at.x + r.w - 190, w: 190 },
                    {
                      label: action,
                      layout: "bare",
                      mouse: true,
                      clearable: true,
                      value: keys.value[action],
                      change: (key) =>
                        keys.change({ ...keys.value, [action]: key }),
                      reset:
                        keys.value[action] === defaults[action]
                          ? undefined
                          : () =>
                              keys.change({
                                ...keys.value,
                                [action]: defaults[action],
                              }),
                    },
                  );
                });
              },
            },
            {
              label: "Find in a log",
              height: 170,
              draw: (r) => {
                drawFindBar(ui, "en-find", r, {
                  query: query.value,
                  change: (q) => {
                    query.change(q);
                    current.change(0);
                  },
                  total: matches.length,
                  current: current.value,
                  go: current.change,
                  close: () => query.change(""),
                  label: "Find in the ship log",
                });
                drawLog(ui, { ...r, y: r.y + 50 }, matches, current.value);
              },
            },
            {
              label: "Key hints and the on-screen keyboard",
              height: 170,
              draw: (r) => {
                drawTextField(ui, "en-type", r, {
                  label: "Beacon message",
                  ...sample("type", ""),
                });
                ui.button(
                  "en-open",
                  "Open the keyboard",
                  { x: r.x, y: r.y + 80, w: 170, h: 36 },
                  () => keyboard.open("en-type"),
                );
                let x = r.x;
                for (const [key, label] of [
                  ["KeyR", "Reload"],
                  ["Ctrl+KeyF", "Find"],
                  ["Pad0", "Select"],
                ])
                  x += drawKeyHint(ui, x, r.y + 134, key, label) + 18;
              },
            },
            {
              label: "Drop a file",
              height: 150,
              draw: (r) =>
                drop.draw(r, {
                  label: "Ship blueprint",
                  noun: "blueprint",
                  accept: [".blueprint"],
                  maxSize: 5e6,
                  maxFiles: 1,
                  files: files.value,
                  add: (added) =>
                    files.change([
                      ...files.value,
                      ...added.map((f) => ({
                        id: String(++count),
                        name: f.name,
                        size: f.size,
                      })),
                    ]),
                  remove: (id) =>
                    files.change(files.value.filter((f) => f.id !== id)),
                }),
            },
            {
              label: "Files added, loading and refused",
              height: 230,
              draw: (r) =>
                full.draw(r, {
                  label: "Fleet blueprints",
                  noun: "blueprint",
                  accept: [".blueprint"],
                  files: held.value,
                  add: () => {},
                  remove: (id) =>
                    held.change(held.value.filter((f) => f.id !== id)),
                }),
            },
          ],
          330,
        );
        keyboard.draw();
        return used;
      };
    },
  },
  {
    id: "examples",
    title: "Complete forms",
    create: (ui) => {
      const card = createCards(ui);
      const taken = ["ISV Halcyon", "Kestrel"];
      const rename = createForm(ui, "ex-rename", {
        initial: { name: "ISV Morning Shepherd" },
        labels: { name: "Ship name" },
        validate: ({ name }) => ({
          name:
            name.trim().length < 3 ? "Use at least 3 characters" : undefined,
        }),
        check: {
          name: (name) =>
            answer(
              taken.some((t) => t.toLowerCase() === name.trim().toLowerCase())
                ? "Another ship is registered with this name"
                : undefined,
            ),
        },
        submit: () => answer(undefined),
        saved: "Registered",
      });
      const waypoint = createForm(ui, "ex-way", {
        initial: {
          name: "Outer marker",
          position: { x: 12400, y: -880, heading: 45 } as Position,
          arrival: 400 as number | null,
          tags: ["ice", "quiet"],
          note: "",
        },
        labels: {
          name: "Name",
          position: "Position",
          arrival: "Arrive within",
          tags: "Tags",
          note: "Note",
        },
        validate: (v) => ({
          name: v.name.trim() ? undefined : "Give the waypoint a name",
          arrival: (v.arrival ?? 0) < 50 ? "Enter 50 m or more" : undefined,
        }),
        submit: () => answer(undefined),
        saved: "Added to the route",
      });
      const tags = createTagField(ui, waypoint.id("tags"));
      const balance = 84200,
        room = 340;
      const trade = createForm(ui, "ex-trade", {
        initial: {
          quantity: 200 as number | null,
          price: 185 as number | null,
          term: 9000 as number | null,
        },
        labels: {
          quantity: "Quantity",
          price: "Price per unit",
          term: "Offer stands for",
        },
        validate: ({ quantity, price }) => ({
          quantity:
            (quantity ?? 0) > room
              ? `Only ${room} units fit in the hold`
              : quantity
                ? undefined
                : "Enter at least 1",
          price:
            (quantity ?? 0) * (price ?? 0) > balance
              ? "This order costs more than your balance"
              : price
                ? undefined
                : "Enter a price",
        }),
        submit: () =>
          answer("The station stopped trading water ice. Try again later."),
      });
      const account = createForm(ui, "ex-account", {
        initial: {
          callSign: "Ilse Marrow",
          email: "ilse@example.com",
          password: "",
          bio: "Pilot of the Morning Shepherd. Ice and medical runs.",
        },
        labels: {
          callSign: "Call sign",
          email: "Email",
          password: "New password",
          bio: "About",
        },
        validate: (v) => ({
          callSign: v.callSign.trim() ? undefined : "Enter a call sign",
          email: isValue(parseEmail(v.email))
            ? undefined
            : "Enter an email such as name@example.com",
          password:
            v.password && v.password.length < 8
              ? "Use at least 8 characters"
              : undefined,
        }),
        submit: () => answer(undefined),
        saved: "Saved",
      });
      return ({ area }) => {
        const gap = 18;
        const columns = area.w >= 820 ? 2 : 1;
        const w = Math.min(560, (area.w - gap * (columns - 1)) / columns);
        const bottoms = Array.from({ length: columns }, () => area.y);
        const place = (
          key: string,
          title: string,
          draw: (r: { x: number; y: number; w: number }) => number,
        ) => {
          const c = bottoms.indexOf(Math.min(...bottoms));
          const at = { x: area.x + c * (w + gap), y: bottoms[c], w };
          bottoms[c] += card(key, at, title, draw) + gap;
        };
        const stack = (
          r: { x: number; y: number; w: number },
          parts: readonly ((r: {
            x: number;
            y: number;
            w: number;
          }) => number)[],
        ) => {
          let y = r.y;
          for (const part of parts) {
            const h = part({ ...r, y });
            if (h) y += h + 8;
          }
          return y - r.y - 8;
        };
        place("rename", "Rename ship", (r) =>
          stack(r, [
            (c) => rename.drawSummary(c),
            (c) =>
              drawTextField(ui, rename.id("name"), c, {
                label: "Ship name",
                hint: "Other ships see the new name at once",
                max: 32,
                count: true,
                ...rename.field("name"),
              }),
            (c) =>
              rename.drawActions(c, {
                submit: "Rename",
                reset: "Undo",
                note: "Costs 500 cr",
              }),
          ]),
        );
        place("trade", "Buy water ice", (r) => {
          const { quantity, price } = trade.values();
          const total = (quantity ?? 0) * (price ?? 0);
          return stack(r, [
            (c) => trade.drawSummary(c),
            (c) =>
              layoutFields(
                c,
                [
                  (f) =>
                    drawNumberField(ui, trade.id("quantity"), f, {
                      label: "Quantity",
                      unit: "units",
                      min: 0,
                      step: 10,
                      hint: `${room} fit in the hold`,
                      ...trade.field("quantity"),
                    }),
                  (f) =>
                    drawCreditsField(ui, trade.id("price"), f, {
                      label: "Price per unit",
                      step: 5,
                      hint: "Station average 178 cr",
                      ...trade.field("price"),
                    }),
                  (f) =>
                    drawDurationField(ui, trade.id("term"), f, {
                      label: "Offer stands for",
                      ...trade.field("term"),
                    }),
                ],
                200,
              ),
            (c) => {
              ui.text("Total", c.x, c.y + 4, 15, palette.muted);
              const text = `${formatNumber(total)} cr`;
              ui.ctx.save();
              ui.ctx.textAlign = "right";
              ui.text(
                text,
                c.x + c.w,
                c.y,
                20,
                total > balance ? palette.red : palette.text,
              );
              ui.text(
                `Balance after the order ${formatNumber(balance - total)} cr`,
                c.x + c.w,
                c.y + 26,
                13,
                palette.muted,
              );
              ui.ctx.restore();
              return 48;
            },
            (c) =>
              trade.drawActions(c, { submit: "Place order", always: true }),
          ]);
        });
        place("way", "Waypoint", (r) =>
          stack(r, [
            (c) => waypoint.drawSummary(c),
            (c) =>
              layoutFields(
                c,
                [
                  (f) =>
                    drawTextField(ui, waypoint.id("name"), f, {
                      label: "Name",
                      required: true,
                      max: 40,
                      ...waypoint.field("name"),
                    }),
                  (f) =>
                    drawDistanceField(ui, waypoint.id("arrival"), f, {
                      label: "Arrive within",
                      step: 50,
                      ...waypoint.field("arrival"),
                    }),
                  [
                    (f) =>
                      drawCoordinatesField(ui, waypoint.id("position"), f, {
                        label: "Position",
                        heading: true,
                        hint: "Paste a pair such as 1,240, -88",
                        ...waypoint.field("position"),
                      }),
                    2,
                  ],
                  [
                    (f) =>
                      tags.draw(f, {
                        label: "Tags",
                        max: 5,
                        optional: true,
                        ...waypoint.field("tags"),
                      }),
                    2,
                  ],
                  [
                    (f) =>
                      drawTextArea(ui, waypoint.id("note"), f, {
                        label: "Note",
                        optional: true,
                        rows: 2,
                        placeholder: "Anything the crew should know",
                        ...waypoint.field("note"),
                      }),
                    2,
                  ],
                ],
                200,
              ),
            (c) =>
              waypoint.drawActions(c, {
                submit: "Add to route",
                always: true,
              }),
          ]),
        );
        place("account", "Account", (r) =>
          stack(r, [
            (c) => account.drawSummary(c),
            (c) =>
              drawFormSection(ui, c, { title: "Profile" }, (s) =>
                layoutFields(
                  s,
                  [
                    (f) =>
                      drawTextField(ui, account.id("callSign"), f, {
                        label: "Call sign",
                        required: true,
                        ...account.field("callSign"),
                      }),
                    (f) =>
                      drawEmailField(ui, account.id("email"), f, {
                        label: "Email",
                        required: true,
                        ...account.field("email"),
                      }),
                    [
                      (f) =>
                        drawTextArea(ui, account.id("bio"), f, {
                          label: "About",
                          rows: 2,
                          count: true,
                          max: 160,
                          ...account.field("bio"),
                        }),
                      2,
                    ],
                  ],
                  200,
                ),
              ),
            (c) =>
              drawFormSection(ui, c, { title: "Security" }, (s) =>
                layoutFields(
                  s,
                  [
                    (f) =>
                      drawPasswordField(ui, account.id("password"), f, {
                        label: "New password",
                        strength: true,
                        hint: "Leave empty to keep the old one",
                        ...account.field("password"),
                      }),
                    (f) =>
                      drawCopyField(ui, "ex-account-id", f, {
                        label: "Account ID",
                        value: "PLT-20931-7C",
                      }),
                  ],
                  200,
                ),
              ),
            (c) =>
              account.drawActions(c, { submit: "Save changes", reset: "Undo" }),
          ]),
        );
        return Math.max(...bottoms) - area.y;
      };
    },
  },
];
