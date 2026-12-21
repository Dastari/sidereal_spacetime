import type { ChoiceOption } from "./options";
import { hudChoiceIcon } from "./paint";
import type { ChoiceNode } from "./trees";
import { factionIcon, type StationClock } from "./world-options";

/** Sample data for the gallery. None of it comes from the game world. */
export const modules: readonly ChoiceOption[] = [
  {
    value: "vulcan",
    label: "Vulcan autocannon",
    description: "Kinetic · 1,200 m · 4 m³",
    icon: hudChoiceIcon("guns"),
    count: 6,
    group: "Weapons",
  },
  {
    value: "lance",
    label: "Lance missile rack",
    description: "Guided · 8 tubes · 9 m³",
    icon: hudChoiceIcon("missile"),
    count: 2,
    group: "Weapons",
  },
  {
    value: "arc",
    label: "Arc disruptor",
    icon: hudChoiceIcon("emp"),
    description: "Shield damage · 600 m",
    disabled: true,
    reason: "Needs Electronics 4",
    group: "Weapons",
  },
  {
    value: "bulwark",
    label: "Bulwark shield",
    description: "420 HP · 38 HP/s",
    icon: hudChoiceIcon("shield"),
    count: 1,
    group: "Defence",
  },
  {
    value: "scrubber",
    label: "Oxygen scrubber",
    description: "6 crew · 40 kW",
    icon: hudChoiceIcon("oxygen"),
    count: 3,
    group: "Life support",
  },
  {
    value: "medbay",
    label: "Medical bay",
    description: "2 beds · 25 kW",
    icon: hudChoiceIcon("medkit"),
    count: 0,
    group: "Life support",
  },
  {
    value: "crane",
    label: "Cargo crane",
    description: "Lifts 12 t · 60 kW",
    icon: hudChoiceIcon("cargo"),
    count: 1,
    group: "Industry",
  },
  {
    value: "fabricator",
    label: "Repair fabricator",
    description: "Uses hull plate and wire",
    icon: hudChoiceIcon("repair"),
    count: 2,
    group: "Industry",
  },
];

const metals = [
  "Aluminium",
  "Cobalt",
  "Copper",
  "Iron",
  "Nickel",
  "Platinum",
  "Silicon",
  "Titanium",
  "Tungsten",
  "Uranium",
];
const forms = ["Ore", "Concentrate", "Ingot", "Plate", "Rod", "Wire"];
const grades = ["C", "B", "A"];
/** 4,320 rows, to show that long lists stay light. */
export const commodities: readonly ChoiceOption[] = Array.from(
  { length: 24 },
  (_, lot) =>
    metals.flatMap((metal) =>
      forms.flatMap((form) =>
        grades.map((grade) => ({
          value: `${metal}-${form}-${grade}-${lot}`.toLowerCase(),
          label: `${metal} ${form.toLowerCase()}`,
          detail: `Grade ${grade} · Lot ${String(lot + 1).padStart(2, "0")}`,
          keywords: `grade ${grade} lot ${lot + 1}`,
        })),
      ),
    ),
).flat();

export const factions: readonly ChoiceOption[] = [
  {
    value: "federation",
    label: "Terran Federation",
    description: "Friendly · 12 stations",
    detail: "+62",
    icon: factionIcon("chevrons", "#37caff"),
  },
  {
    value: "aurelian",
    label: "Aurelian Combine",
    description: "Neutral · 7 stations",
    detail: "+4",
    icon: factionIcon("sun", "#ffd560"),
  },
  {
    value: "industrial",
    label: "Forge Syndicate",
    description: "Neutral · 9 stations",
    detail: "−11",
    icon: factionIcon("cog", "#ff9a39"),
  },
  {
    value: "crystalline",
    label: "Crystalline Choir",
    description: "Neutral · 3 stations",
    detail: "0",
    icon: factionIcon("crystal", "#b58cff"),
  },
  {
    value: "riftjack",
    label: "Riftjack Clans",
    icon: factionIcon("claw", "#ff5d73"),
    disabled: true,
    reason: "At war with your crew",
  },
];

export const clocks: readonly StationClock[] = [
  { id: "utc", name: "Universal time", system: "All systems", offset: 0 },
  { id: "halcyon", name: "Halcyon Ring", system: "Sol", offset: 330 },
  { id: "meridian", name: "Meridian Yard", system: "Sol", offset: -480 },
  { id: "ossuary", name: "Ossuary Gate", system: "Kestrel", offset: 765 },
  { id: "tern", name: "Tern Refuelling", system: "Kestrel", offset: 60 },
  { id: "cinder", name: "Cinder Works", system: "Vasa", offset: -210 },
];

export const deckTree: readonly ChoiceNode[] = [
  {
    value: "deck-1",
    label: "Main deck",
    children: [
      {
        value: "bridge",
        label: "Bridge",
        children: [
          {
            value: "helm",
            label: "Helm console",
            icon: hudChoiceIcon("heading"),
          },
          {
            value: "sensors",
            label: "Sensor desk",
            icon: hudChoiceIcon("scan"),
          },
        ],
      },
      {
        value: "engineering",
        label: "Engineering",
        children: [
          {
            value: "reactor",
            label: "Reactor core",
            icon: hudChoiceIcon("radiation"),
          },
          {
            value: "coolant",
            label: "Coolant pump",
            icon: hudChoiceIcon("gear"),
          },
          {
            value: "capacitor",
            label: "Capacitor bank",
            icon: hudChoiceIcon("bolt"),
          },
        ],
      },
      {
        value: "medical",
        label: "Medical bay",
        children: [
          {
            value: "bed-1",
            label: "Treatment bed 1",
            icon: hudChoiceIcon("medkit"),
          },
          {
            value: "bed-2",
            label: "Treatment bed 2",
            icon: hudChoiceIcon("medkit"),
            disabled: true,
            reason: "No power",
          },
        ],
      },
    ],
  },
  {
    value: "hold",
    label: "Cargo hold",
    children: [
      { value: "rack-a", label: "Rack A", icon: hudChoiceIcon("cargo") },
      { value: "rack-b", label: "Rack B", icon: hudChoiceIcon("cargo") },
      { value: "crane", label: "Crane", icon: hudChoiceIcon("gear") },
    ],
  },
  {
    value: "hull",
    label: "Outer hull",
    children: [
      {
        value: "turret-port",
        label: "Port turret",
        icon: hudChoiceIcon("guns"),
      },
      {
        value: "turret-star",
        label: "Starboard turret",
        icon: hudChoiceIcon("guns"),
      },
      { value: "airlock", label: "Airlock", icon: hudChoiceIcon("oxygen") },
    ],
  },
];
export const destinations: readonly ChoiceNode[] = [
  {
    value: "sol",
    label: "Sol",
    description: "Federation space",
    icon: hudChoiceIcon("heading"),
    children: [
      {
        value: "halcyon",
        label: "Halcyon Ring",
        description: "Trade station",
        children: [
          { value: "halcyon-3", label: "Dock 3", detail: "40 m" },
          { value: "halcyon-7", label: "Dock 7", detail: "80 m" },
          {
            value: "halcyon-9",
            label: "Dock 9",
            disabled: true,
            reason: "Occupied",
          },
        ],
      },
      {
        value: "meridian",
        label: "Meridian Yard",
        description: "Shipyard",
        children: [
          { value: "meridian-1", label: "Slip 1", detail: "120 m" },
          { value: "meridian-2", label: "Slip 2", detail: "120 m" },
        ],
      },
    ],
  },
  {
    value: "kestrel",
    label: "Kestrel",
    description: "Open space",
    icon: hudChoiceIcon("heading"),
    children: [
      {
        value: "ossuary",
        label: "Ossuary Gate",
        description: "Salvage field",
        children: [{ value: "ossuary-1", label: "Mooring 1", detail: "60 m" }],
      },
      { value: "tern", label: "Tern Refuelling", description: "Fuel only" },
    ],
  },
  {
    value: "vasa",
    label: "Vasa",
    description: "Riftjack space",
    icon: hudChoiceIcon("crosshair"),
    disabled: true,
    reason: "No charted route",
  },
];

export const hullPaint = [
  { color: "#edf5ff", label: "Hull white" },
  { color: "#8b98ab", label: "Bare metal" },
  { color: "#232840", label: "Night blue" },
  { color: "#cd2747", label: "Signal red" },
  { color: "#ff9a39", label: "Salvage orange" },
  { color: "#ffd560", label: "Combine gold" },
  { color: "#44dfa1", label: "Reactor green" },
  { color: "#37caff", label: "Federation cyan" },
  { color: "#2a5bd7", label: "Fleet blue" },
  { color: "#9656db", label: "Nebula purple" },
] as const;
