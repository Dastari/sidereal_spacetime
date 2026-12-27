/** One of each kind of thing in space, selected at the helm: `?state=target-ship` and so on. The
 * words are those of `apps/client/src/space-targets.ts`. */
import type { GameUIState } from "../../packages/canvas-ui/src";
import type { DockingPanelState } from "../../packages/canvas-ui/src/docking-panel";
import type {
  TargetReading,
  TargetView,
} from "../../packages/canvas-ui/src/target-window";

type Details = NonNullable<GameUIState["objectDetails"]>;
export interface TargetFixture {
  readonly details: Details;
  readonly view: TargetView;
  readonly readings: readonly TargetReading[];
}
const berths: DockingPanelState = {
  station: "Keystone",
  phase: "",
  rangeM: 900,
  free: ["P1", "P2", "C1", "C2", "C3"].map((id) => ({ id, place: "Pad" })),
  berthId: "",
  queue: 0,
  pending: false,
  control: true,
};
const readings = (distance: string, speed: string, bearing: string) => [
  { label: "Distance", value: distance },
  { label: "Relative speed", value: speed },
  { label: "Bearing", value: bearing },
];
const fly = { id: "fly", label: "Fly there", allowed: true, key: "P" };
const make = (
  id: string,
  details: Omit<Details, "placementId" | "actions" | "target">,
  view: Omit<TargetView, "id">,
  readings: readonly TargetReading[],
): TargetFixture => ({
  details: { placementId: id, target: true, actions: [], ...details },
  view: { id, ...view },
  readings,
});

export const targets: Record<string, TargetFixture> = {
  ship: make(
    "space:ship:raider",
    {
      name: "Raider",
      category: "Ship",
      brief: { icon: "ship", line: "S · Corsair · Drift Clans" },
      stats: [
        { label: "Shields", value: "18%", meter: 0.18 },
        { label: "Hull", value: "62%", meter: 0.62 },
        { label: "Faction", value: "Drift Clans" },
        { label: "Class", value: "S · Corsair" },
        { label: "Condition", value: "Damaged" },
      ],
      summary: "Live scanner telemetry.",
      status: "Telemetry",
      vitals: { shield: 18, hull: 62 },
    },
    { chip: { text: "Hostile", tone: "danger" }, rows: [fly] },
    readings("1.5 km", "86 m/s", "41°"),
  ),
  station: make(
    "space:station:keystone",
    {
      name: "Keystone",
      category: "Station",
      brief: { icon: "station", line: "Station · Federation" },
      stats: [
        { label: "Owner", value: "Federation" },
        { label: "Berths", value: "14" },
        {
          label: "Services",
          value: "Docking control, cargo bays, 6 shops, fuel and rounds",
        },
      ],
    },
    { rows: [fly], docking: berths },
    readings("900 m", "142 m/s", "318°"),
  ),
  gate: make(
    "space:gate:bise",
    {
      name: "Bise",
      category: "Jump gate",
      brief: { icon: "jump-gate", line: "Jump gate to Acubens · Free" },
      stats: [
        { label: "Leads to", value: "Acubens" },
        { label: "Price", value: "Free" },
        { label: "Owner", value: "Riftjack" },
      ],
    },
    {
      chip: { text: "Ready", tone: "success" },
      note: "Fly to the light in front of the gate.",
      rows: [
        { id: "gate-open", label: "Open the gate", allowed: true, key: "E" },
        { ...fly, label: "Fly to the gate" },
      ],
    },
    readings("640 m", "22 m/s", "12°"),
  ),
  rock: make(
    "asteroid:4711",
    {
      name: "Asteroid",
      category: "Asteroid",
      brief: { icon: "asteroid", line: "42 m · Iron ore and ice" },
      stats: [
        { label: "Diameter", value: "42 m" },
        { label: "Lies", value: "8 m below you" },
        { label: "Found in it", value: "Iron ore and ice" },
      ],
    },
    {
      rows: [
        { id: "mine-start", label: "Mine it", allowed: true, key: "E" },
        fly,
      ],
    },
    readings("120 m", "3.4 m/s", "355°"),
  ),
  planet: make(
    "space:body:planet",
    {
      name: "Gregale",
      category: "Planet",
      brief: { icon: "planet", line: "Ocean planet · Large" },
      stats: [
        { label: "Class", value: "Ocean planet" },
        { label: "Size", value: "Large" },
        { label: "Moons", value: "2" },
        { label: "Close by", value: "Keystone, Bise" },
      ],
    },
    { rows: [fly] },
    readings("48.2 km", "142 m/s", "204°"),
  ),
  wreck: make(
    "salvage:9",
    {
      name: "Wayfarer",
      category: "Wreck",
      brief: { icon: "hull", line: "Wreck" },
      stats: [],
    },
    {
      note: "A salvage projector or a salvage drone brings it aboard. Or go out to it.",
      rows: [fly],
    },
    readings("310 m", "9.2 m/s", "77°"),
  ),
  unknown: make(
    "space:ship:unknown",
    {
      name: "Contact",
      category: "Ship",
      brief: { icon: "ship", line: "Ship · not identified" },
      stats: ["Shields", "Hull", "Faction", "Class", "Condition", "Speed"].map(
        (label) => ({ label, value: "Scan required", unknown: true }),
      ),
      summary: "Bring the contact into scanner coverage.",
      status: "Visual contact",
    },
    { rows: [fly] },
    readings("6.8 km", "—", "163°"),
  ),
};
