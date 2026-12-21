import { palette, type CanvasUI } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import { createComposer, drawChatText } from "./composer";
import {
  drawCoordinatesField,
  drawCreditsField,
  drawDistanceField,
  drawDurationField,
  drawHeadingField,
  drawMassField,
  drawNumberField,
  drawPercentField,
  drawPortField,
  drawTimeField,
  drawVolumeField,
  type Position,
} from "./number-fields";
import type { Suggestion } from "./suggestions";
import { createTagField } from "./tag-field";
import {
  drawAddressField,
  drawCodeField,
  drawCopyField,
  drawEmailField,
  drawInlineEdit,
  drawPasswordField,
  drawPatternField,
  drawPhoneField,
  drawSearchBox,
  drawSecretField,
  drawTextArea,
  drawTextField,
  drawUrlField,
} from "./text-fields";

/** Local sample values, so every specimen can be edited. */
export function sampleValues(ui: CanvasUI) {
  const values = new Map<string, unknown>();
  return <T>(key: string, initial: T) => ({
    value: (values.has(key) ? values.get(key) : initial) as T,
    change: (value: T) => {
      values.set(key, value);
      ui.invalidate();
    },
  });
}

const crew: Suggestion[] = [
  { id: "ilse", label: "Ilse Marrow", description: "Pilot, bay 2" },
  { id: "ivo", label: "Ivo Tann", description: "Engineer" },
  { id: "imara", label: "Imara Sol", description: "Surveyor" },
  { id: "kade", label: "Kade Orrin", description: "Away since 14:10" },
];
const commands: Suggestion[] = [
  { id: "hail", label: "hail", description: "Open a channel to a ship" },
  { id: "invite", label: "invite", description: "Invite a pilot to the crew" },
  { id: "mark", label: "mark", description: "Share your position" },
  {
    id: "mute",
    label: "mute",
    description: "Hide messages from a pilot",
    icon: "eye-off",
  },
  {
    id: "clear",
    label: "clear",
    description: "Officers only",
    disabled: true,
  },
];
const cargo: Suggestion[] = [
  "Iron ore",
  "Iron plate",
  "Titanium ore",
  "Water ice",
  "Hydrogen",
  "Medical supplies",
  "Machine parts",
  "Copper wire",
].map((label) => ({ id: label, label }));

export const fieldPages: readonly KitPage[] = [
  {
    id: "field",
    title: "Field states",
    create: (ui) => {
      const sample = sampleValues(ui);
      return ({ area }) =>
        drawSpecimens(ui, area, [
          {
            label: "Label and hint",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-hint", r, {
                label: "Vessel name",
                hint: "Shown to every ship in scan range",
                ...sample("hint", "ISV Morning Shepherd"),
              }),
          },
          {
            label: "Required, with a count",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-count", r, {
                label: "Call sign",
                required: true,
                count: true,
                max: 12,
                ...sample("count", "SHEPHERD-2"),
              }),
          },
          {
            label: "Optional",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-optional", r, {
                label: "Registry note",
                optional: true,
                placeholder: "Add a note for dock control",
                ...sample("optional", ""),
              }),
          },
          {
            label: "Error",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-error", r, {
                label: "Vessel name",
                error: "ISV Halcyon is already registered here",
                ...sample("error", "ISV Halcyon"),
              }),
          },
          {
            label: "Warning",
            height: 82,
            draw: (r) =>
              drawCreditsField(ui, "fs-warning", r, {
                label: "Offer",
                warning: "31% above the station average",
                ...sample<number | null>("warning", 18400),
              }),
          },
          {
            label: "Success",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-success", r, {
                label: "Docking permit",
                success: "Valid until 06:00",
                ...sample("success", "HRB-2207-K"),
              }),
          },
          {
            label: "Prefix and unit",
            height: 82,
            draw: (r) =>
              drawNumberField(ui, "fs-slots", r, {
                label: "Cruise limit",
                prefix: "Max",
                unit: "m/s",
                aside: "Hull rated 420",
                stepper: false,
                ...sample<number | null>("slots", 340),
              }),
          },
          {
            label: "Read only",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-read", r, {
                label: "Home port",
                readOnly: true,
                hint: "Change it at the port office",
                ...sample("read", "Kestrel Yard"),
              }),
          },
          {
            label: "Disabled",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-off", r, {
                label: "Autopilot profile",
                disabled: true,
                hint: "Needs an installed AI module",
                ...sample("off", "Standard"),
              }),
          },
          {
            label: "Waiting for the server",
            height: 82,
            draw: (r) =>
              drawTextField(ui, "fs-pending", r, {
                label: "Vessel name",
                pending: true,
                hint: "Registering the new name",
                ...sample("pending", "ISV Long Meridian"),
              }),
          },
          {
            label: "Label beside the control",
            height: area.w < 360 ? 168 : 128,
            wide: true,
            draw: (r) => {
              const w = Math.min(560, r.w);
              const h = drawTextField(
                ui,
                "fs-inline",
                { ...r, w },
                {
                  label: "Transponder name",
                  layout: "inline",
                  ...sample("inline", "SHEPHERD"),
                },
              );
              drawCreditsField(
                ui,
                "fs-inline-2",
                { ...r, y: r.y + h, w },
                {
                  label: "Docking budget",
                  layout: "inline",
                  hint: "Fees above this ask first",
                  ...sample<number | null>("inline-2", 1200),
                },
              );
            },
          },
        ]);
    },
  },
  {
    id: "text",
    title: "Text fields",
    create: (ui) => {
      const sample = sampleValues(ui);
      return ({ area }) =>
        drawSpecimens(ui, area, [
          {
            label: "Search",
            height: 60,
            draw: (r) =>
              drawSearchBox(ui, "tx-search", r, {
                placeholder: "Search cargo",
                results: "3 of 48",
                ...sample("search", "titan"),
              }),
          },
          {
            label: "Rename in place",
            height: 60,
            draw: (r) => {
              const { value, change } = sample("rename", "Morning Shepherd");
              drawInlineEdit(
                ui,
                "tx-rename",
                { ...r, h: 38 },
                {
                  label: "Ship name",
                  value,
                  commit: change,
                  validate: (v) =>
                    v.length < 3 ? "Use at least 3 characters" : undefined,
                },
              );
            },
          },
          {
            label: "Password",
            height: 82,
            draw: (r) =>
              drawPasswordField(ui, "tx-password", r, {
                label: "Password",
                ...sample("password", "harbour-gate"),
              }),
          },
          {
            label: "New password",
            height: 82,
            draw: (r) =>
              drawPasswordField(ui, "tx-strength", r, {
                label: "New password",
                strength: true,
                hint: "At least 8 characters",
                ...sample("strength", "copper-lantern9"),
              }),
          },
          {
            label: "Email",
            height: 82,
            draw: (r) =>
              drawEmailField(ui, "tx-email", r, {
                label: "Email",
                ...sample("email", "ilse.marrow@gmial.com"),
              }),
          },
          {
            label: "Web address",
            height: 82,
            draw: (r) =>
              drawUrlField(ui, "tx-url", r, {
                label: "Company page",
                ...sample("url", "https://example.com/kestrel-yard"),
              }),
          },
          {
            label: "Phone",
            height: 82,
            draw: (r) =>
              drawPhoneField(ui, "tx-phone", r, {
                label: "Phone",
                ...sample("phone", "+442079460958"),
              }),
          },
          {
            label: "Host and port",
            height: 82,
            draw: (r) =>
              drawAddressField(ui, "tx-host", r, {
                label: "Relay",
                hint: "Paste a full address into either box",
                ...(() => {
                  const { value, change } = sample("host", {
                    host: "relay.sidereal.example",
                    port: "4433",
                  });
                  return { ...value, change };
                })(),
              }),
          },
          {
            label: "Fixed format",
            height: 82,
            draw: (r) =>
              drawPatternField(ui, "tx-pattern", r, {
                label: "Registry number",
                pattern: "AA-9999-A",
                hint: "Two letters, four digits, one letter",
                ...sample("pattern", "KY-774"),
              }),
          },
          {
            label: "Read and copy",
            height: 82,
            draw: (r) =>
              drawCopyField(ui, "tx-copy", r, {
                label: "Ship ID",
                value: "BX-7741-0093-MERIDIAN",
              }),
          },
          {
            label: "Secret",
            height: 82,
            draw: (r) =>
              drawSecretField(ui, "tx-secret", r, {
                label: "Fleet key",
                value: "kst_4f91c07a55de",
                hint: "Copying works without showing it",
              }),
          },
          {
            label: "One-time code",
            height: 92,
            draw: (r) =>
              drawCodeField(ui, "tx-code", r, {
                label: "Code from your email",
                ...sample("code", "4471"),
              }),
          },
          {
            label: "Several lines, grows to eight",
            height: 190,
            wide: true,
            draw: (r) =>
              drawTextArea(
                ui,
                "tx-area",
                { ...r, w: Math.min(r.w, 640) },
                {
                  label: "Standing orders",
                  count: true,
                  max: 400,
                  ...sample(
                    "area",
                    "Hold at 400 m until bay two clears.\nIf the tender hails, answer on channel 6 and match its speed.\nNo cutting tools near the fuel lines.",
                  ),
                },
              ),
          },
        ]);
    },
  },
  {
    id: "numbers",
    title: "Numbers and units",
    create: (ui) => {
      const sample = sampleValues(ui);
      const number = (key: string, initial: number) =>
        sample<number | null>(key, initial);
      return ({ area }) =>
        drawSpecimens(ui, area, [
          {
            label: "Number with stepper",
            height: 82,
            draw: (r) =>
              drawNumberField(ui, "nm-number", r, {
                label: "Crew berths",
                min: 1,
                max: 24,
                hint: "1 to 24",
                ...number("number", 6),
              }),
          },
          {
            label: "Drag to adjust",
            height: 82,
            draw: (r) =>
              drawNumberField(ui, "nm-scrub", r, {
                label: "Thruster trim",
                min: -10,
                max: 10,
                step: 0.1,
                decimals: 1,
                unit: "deg",
                scrub: true,
                hint: "Drag the grip, or use the arrow keys",
                ...number("scrub", -2.4),
              }),
          },
          {
            label: "Percent",
            height: 82,
            draw: (r) =>
              drawPercentField(ui, "nm-percent", r, {
                label: "Reactor output",
                step: 0.05,
                ...number("percent", 0.85),
              }),
          },
          {
            label: "Credits",
            height: 82,
            draw: (r) =>
              drawCreditsField(ui, "nm-credits", r, {
                label: "Buy price",
                hint: "12.5k and 3m also work",
                ...number("credits", 128500),
              }),
          },
          {
            label: "Duration",
            height: 82,
            draw: (r) =>
              drawDurationField(ui, "nm-duration", r, {
                label: "Contract length",
                max: 14 * 86400,
                ...number("duration", 9000),
              }),
          },
          {
            label: "Time",
            height: 82,
            draw: (r) =>
              drawTimeField(ui, "nm-time", r, {
                label: "Departure",
                ...number("time", 21 * 60 + 40),
              }),
          },
          {
            label: "Mass",
            height: 82,
            draw: (r) =>
              drawMassField(ui, "nm-mass", r, {
                label: "Cargo limit",
                max: 60000,
                stepper: true,
                ...number("mass", 14500),
              }),
          },
          {
            label: "Volume",
            height: 82,
            draw: (r) =>
              drawVolumeField(ui, "nm-volume", r, {
                label: "Hold reserved",
                ...number("volume", 12.5),
              }),
          },
          {
            label: "Distance",
            height: 82,
            draw: (r) =>
              drawDistanceField(ui, "nm-distance", r, {
                label: "Alert range",
                ...number("distance", 2400),
              }),
          },
          {
            label: "Port",
            height: 82,
            draw: (r) =>
              drawPortField(ui, "nm-port", r, {
                label: "Listen on",
                ...number("port", 4433),
              }),
          },
          {
            label: "Heading",
            height: 82,
            draw: (r) =>
              drawHeadingField(ui, "nm-heading", r, {
                label: "Approach heading",
                ...number("heading", 132),
              }),
          },
          {
            label: "Out of range",
            height: 82,
            draw: (r) =>
              drawNumberField(ui, "nm-error", r, {
                label: "Units to load",
                error: "Only 340 fit in the hold",
                unit: "units",
                ...number("error", 420),
              }),
          },
          {
            label: "Position and heading",
            height: 126,
            wide: true,
            draw: (r) =>
              drawCoordinatesField(
                ui,
                "nm-position",
                { ...r, w: Math.min(r.w, 620) },
                {
                  label: "Waypoint",
                  heading: true,
                  copy: true,
                  hint: "Paste a pair such as 1,240, -88",
                  ...sample<Position>("position", {
                    x: 12400,
                    y: -880.5,
                    heading: 45,
                  }),
                },
              ),
          },
        ]);
    },
  },
  {
    id: "tags",
    title: "Tags and chat",
    create: (ui) => {
      const sample = sampleValues(ui);
      const tags = createTagField(ui, "tg-free");
      const closed = createTagField(ui, "tg-closed");
      const quiet = createTagField(ui, "tg-off");
      const chat = createComposer(ui, "tg-chat");
      const refused = createComposer(ui, "tg-refused");
      const shut = createComposer(ui, "tg-shut");
      return ({ area }) =>
        drawSpecimens(
          ui,
          area,
          [
            {
              label: "Free tags",
              height: 114,
              draw: (r) => {
                const { value, change } = sample("free", [
                  "convoy",
                  "low fuel",
                  "bay two",
                ]);
                tags.draw(r, {
                  label: "Log tags",
                  value,
                  change,
                  max: 6,
                  hint: "Enter or a comma adds a tag",
                });
              },
            },
            {
              label: "From a list",
              height: 114,
              draw: (r) => {
                const { value, change } = sample("closed", [
                  "Iron ore",
                  "Water ice",
                ]);
                closed.draw(r, {
                  label: "Wanted cargo",
                  value,
                  change,
                  suggestions: cargo,
                  closed: true,
                });
              },
            },
            {
              label: "Read only",
              height: 114,
              draw: (r) =>
                quiet.draw(r, {
                  label: "Licences",
                  readOnly: true,
                  value: ["Haulage", "Salvage"],
                  change: () => {},
                }),
            },
            {
              label: "Message with @ and /",
              height: 172,
              draw: (r) => {
                const draft = sample("draft", "");
                const log = sample("log", [
                  "Fuel lines are **clear** in bay two.",
                  "@Ilse-Marrow run `purge 3` before you leave, notes at https://example.com/purge",
                ]);
                let y = r.y;
                for (const line of log.value.slice(-2)) {
                  y += drawChatText(ui, { ...r, y }, line) + 6;
                }
                chat.draw(
                  { ...r, y },
                  {
                    label: "Message to crew",
                    placeholder: "Message the crew",
                    ...draft,
                    people: crew,
                    commands,
                    send: (text) => {
                      log.change([...log.value, text]);
                      draft.change("");
                    },
                  },
                );
              },
            },
            {
              label: "Refused",
              height: 172,
              draw: (r) =>
                refused.draw(r, {
                  ...sample(
                    "refused",
                    "Selling two hundred units of water ice at the outer marker, collect before the convoy leaves at 21:40",
                  ),
                  max: 120,
                  error: "Wait 12 s before sending again",
                  people: crew,
                  send: () => {},
                }),
            },
            {
              label: "Closed channel",
              height: 172,
              draw: (r) => {
                shut.draw(r, {
                  value: "",
                  change: () => {},
                  disabled: true,
                  placeholder: "Out of radio range",
                  people: crew,
                  send: () => {},
                });
                ui.text(
                  "Nearest relay 14 km",
                  r.x,
                  r.y + 78,
                  13,
                  palette.muted,
                  r.w,
                );
              },
            },
          ],
          300,
        );
    },
  },
];
