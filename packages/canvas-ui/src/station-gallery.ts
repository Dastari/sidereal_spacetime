import {
  createRepairWindow,
  type RepairDeskView,
  type StationRepair,
} from "./station-repair";
/** Gallery samples of the station screens. Nothing is sent. */
import { drawSlotPlan } from "./slot-plan";
import type { Rect } from "./layout";
import { ARENA_PRIZES } from "@sidereal/content/arena-prizes";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { MAX_DRONES } from "@sidereal/sim/drones";
import { drawBuildLine, type BuildLineState } from "./build-line";
import { createDockingPanel, type DockingPanelState } from "./docking-panel";
import {
  createDroneBoard,
  createDroneSetup,
  createPrizeBoard,
  FIRST_ORDER,
  type DroneConsoleState,
} from "./drone-console";
import { drawSpecimens, type KitPage } from "./kit/gallery-page";
import { drawActionRows } from "./kit/overlays/action-tip";
import { drawCommsRows, type CommsContact } from "./comms-window";
import {
  drawTargetKind,
  drawTargetNote,
  drawTargetReadings,
  type TargetReading,
  type TargetView,
} from "./target-window";
import { drawNoticeMeter, drawWatched } from "./notice-meter";
import {
  drawQuestOffer,
  drawQuestTracker,
  type QuestView,
  drawTalkChoice,
  drawWarning,
  drawWorkMark,
  WARNING_H,
  type TalkChoice,
} from "./talk";
import { drawHangarPanel, hangarPanelHeight } from "./hangar-panel";
import { createResearchDesk } from "./research-desk";
import { goalLine } from "./phone/goal";
import { sampleResearch } from "./research-gallery";
import { drawSpeechBubble } from "./speech-bubble";
import {
  drawStationLiftPanel,
  drawStationStaffButton,
  type StationWayNotice,
} from "./station-lift";
import {
  drawStationWayNotice,
  drawWayChip,
  createWayMemory,
  WAY_LINE_MS,
  wayChipWidth,
} from "./way-notice";

const REWARD = {
  money: [{ currency: "credits", amount: 150 }],
  experience: 40,
  items: [{ definition: inventoryDefinition("medkit"), count: 2 }],
} as const;
const quest = {
  level: 1,
  giver: "Ahmed Marrero",
  place: "Orion Crest stores",
  parts: [],
  reward: REWARD,
  tracked: true,
  way: true,
};
const QUESTS: readonly QuestView[] = [
  {
    ...quest,
    id: "patrol",
    name: "Patrol around the station",
    ready: false,
    steps: [{ text: "Fly to four points", done: false, have: 2, of: 4 }],
  },
  {
    ...quest,
    id: "feet",
    name: "Find your feet",
    ready: true,
    steps: [{ text: "Report back", done: false }],
  },
];
const ANSWERS: readonly TalkChoice[] = (
  [
    ["say", "Good to see you."],
    ["ask", "What should I see on this station?"],
    ["quest", "Do you have any work?", { hint: "reward" }],
    ["shop", "Show me what you have."],
    ["pay", "Take this for your trouble.", { hint: "price", hintText: "250" }],
    ["give", "Here are your medkits.", { hint: "experience" }],
    ["threat", "Hand it over.", { hint: "fight" }],
    ["ask", "What about that good locker?", { locked: "Earn 100 Chits first" }],
    ["leave", "I have to go.", { hint: "ends" }],
  ] as const
).map(([kind, text, more], i) => ({ n: i + 1, kind, text, ...more }));
const SCORES: DroneConsoleState["scores"] = [
  ["Sample one", true, 300, 66, 45, 3, 33.4, 31.3],
  ["Sample two", false, 184, 58, 26, 1, 21.8, 22.6],
].map(([name, own, damage, shots, hits, kills, farthestM, bestDps], i) => ({
  id: String(i),
  name: name as string,
  own: own as boolean,
  damage: damage as number,
  taken: 49,
  shots: shots as number,
  hits: hits as number,
  kills: kills as number,
  falls: 0,
  farthestM: farthestM as number,
  dps: bestDps as number,
  bestDps: bestDps as number,
}));
const FALLS: DroneConsoleState["falls"] = [
  ["Trooper", "Carbine", "shot", 7.7, 3.1],
  ["Trooper", "Carbine", "shot", 5.7, 2.4],
  ["Sniper", "Frag charge", "blast", 14.2, 0.9],
].map(([drone, weapon, how, distanceM, seconds], i) => ({
  id: String(i),
  name: SCORES[i % 2]!.name,
  drone: drone as string,
  number: i + 1,
  level: 3,
  weapon: weapon as string,
  how: how as string,
  distanceM: distanceM as number,
  seconds: seconds as number,
  atMs: i,
}));

const drones: KitPage = {
  id: "drones",
  title: "Drone console",
  create: (ui) => {
    const setup = createDroneSetup(ui, "gallery-drones"),
      board = createDroneBoard(ui, "gallery-board");
    let order = FIRST_ORDER,
      endlessAmmo = false,
      standing = 0;
    return ({ area: r }) => {
      const wide = r.w >= 860,
        column = wide ? (r.w - 24) / 2 : r.w,
        touch = ui.pointerType === "touch";
      const state: DroneConsoleState = {
        standing,
        room: MAX_DRONES - standing,
        wave: 0,
        endlessAmmo,
        armour: [
          { value: "none", label: "None" },
          { value: "light", label: "Light" },
          { value: "heavy", label: "Heavy" },
        ],
        scores: SCORES,
        falls: FALLS,
      };
      const height = setup.draw(
        { ...r, w: column },
        state,
        order,
        (next) => {
          order = next;
          ui.invalidate();
        },
        {
          spawn: ({ count }) => {
            standing += count;
            ui.invalidate();
          },
          clear: () => {
            standing = 0;
            ui.invalidate();
          },
          collect: () => {},
          ammo: (on) => {
            endlessAmmo = on;
            ui.invalidate();
          },
          close: () => {},
        },
        touch,
      );
      const at = wide
        ? { x: r.x + column + 24, y: r.y }
        : { x: r.x, y: r.y + height + 24 };
      board.draw({ ...at, w: column, h: 260 }, state);
      return wide ? Math.max(height, 260) : height + 24 + 260;
    };
  },
};

const arenaPrizes: KitPage = {
  id: "arena-prizes",
  title: "Arena prizes",
  create: (ui) => {
    const board = createPrizeBoard(ui, "gallery-prizes"),
      prizes = new Map<string, "won" | "collected">(
        ARENA_PRIZES[""]!.slice(0, 2).map(
          (p, n) => [p.definitionId, n ? "won" : "collected"] as const,
        ),
      );
    let side = "";
    return ({ area: r }) => {
      board.draw(
        { ...r, w: Math.min(620, r.w), h: 520 },
        { prizes },
        side,
        (next) => {
          side = next;
          ui.invalidate();
        },
        (id) => {
          prizes.set(id, "collected");
          ui.invalidate();
        },
      );
      return 520;
    };
  },
};

const research: KitPage = {
  id: "research",
  title: "Research desk",
  create: (ui) => {
    const { view, actions } = sampleResearch(ui),
      desk = createResearchDesk(view, actions);
    return ({ area: r }) =>
      desk.paint(ui, { ...r, w: Math.min(560, r.w) }) + 20;
  },
};

const buildLine: KitPage = {
  id: "build-line",
  title: "Build a line",
  create: (ui) => {
    let selected = "belt",
      level = 1,
      planned = true;
    const state = (): BuildLineState => ({
      tools: [
        { id: "belt", name: "Belt", text: "1 iron ingot each", icon: "move" },
        {
          id: "ramp",
          name: "Ramp or lift",
          short: "Ramp",
          text: "2 iron ingots",
          icon: "arrow-up-down",
        },
        {
          id: "splitter",
          name: "Splitter",
          text: "4 iron ingots",
          icon: "split",
        },
        { id: "merger", name: "Merger", text: "4 iron ingots", icon: "merge" },
        { id: "crate", name: "Crate", text: "8 iron ingots", icon: "crate" },
        {
          id: "smelter",
          name: "Small smelter",
          group: "Small",
          family: "smelter",
          detail: "3 × 2 m · 1 lane · 60 kW",
          picture: "/assets/factory/icons/smelter-sm.webp",
          short: "Smelter",
          text: "16 iron, 4 copper",
          icon: "smelter",
        },
        {
          id: "largeSmelter",
          group: "Large",
          family: "smelter",
          name: "Large smelter",
          short: "Smelter",
          picture: "/assets/factory/icons/smelter-lg.webp",
          text: "48 iron, 12 copper",
          detail: "3 × 6 m · 3 lanes · 180 kW",
          icon: "smelter",
        },
        // As many as a ship offers, so that a full list is what gets looked at.
        ...(
          [
            "Press",
            "Refinery",
            "Polymer plant",
            "Parts fabricator",
            "Module fabricator",
            "Heavy fabricator",
            "Composite fabricator",
            "Recycler",
          ] as const
        ).map((short) => ({
          id: short,
          group: "Small",
          name: `Small ${short.toLowerCase()}`,
          short,
          text: "62 iron, 16 copper",
          icon: "fabricator" as const,
        })),
        {
          id: "take",
          name: "Take away",
          text: "Gives its materials back",
          icon: "trash",
        },
      ],
      selected,
      choose: (id) => {
        selected = id;
        ui.invalidate();
      },
      note: "A whole line fits into this room.",
      status: planned ? "Fits: 1 belt and a crate" : "Choose a piece",
      tone: planned ? "ok" : "idle",
      price: planned ? "Costs 24 iron ingots and 4 copper cathodes" : "",
      metal: "In crates: 30 iron, 12 copper. Carried: 10 iron, 4 copper",
      planned,
      plan: String(planned),
      canBuild: planned,
      pending: false,
      level: {
        name: `Level ${level} of 3`,
        short: `Level ${level}`,
        text: "On the deck",
        next: () => {
          level = (level % 3) + 1;
          ui.invalidate();
        },
      },
      turn: () => {},
      clear: () => {
        planned = false;
        ui.invalidate();
      },
      build: () => {},
    });
    return ({ area: r }) => {
      const h = r.w >= 900 ? 740 : 700;
      drawBuildLine(ui, state, () => {}, { ...r, h });
      return h;
    };
  },
};

const lift: KitPage = {
  id: "lift",
  title: "Lift and doors",
  create: (ui) => {
    let called = 1,
      shut = false,
      into = "own",
      inside = ["Aisha Moreau"];
    return ({ area }) =>
      drawSpecimens(ui, area, [
        {
          label: "The panel inside a lift",
          height: 206,
          draw: (r) =>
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
                called: [called],
                way: 2,
              },
              (deck) => {
                called = deck;
                ui.invalidate();
              },
            ),
        },
        {
          label: "At the lock of an own hangar",
          height: 300,
          draw: (r) => {
            const people = ["Aisha Moreau", "Ahmed Marrero"].map((name) => ({
                id: name,
                name,
              })),
              state = {
                hangars: [
                  { shipId: "own", shipName: "Wren", enters: into === "own" },
                  {
                    ...{ shipId: "friend", shipName: "Heron" },
                    ownerName: "Ahmed Marrero",
                    enters: into === "friend",
                  },
                ],
                own: {
                  shipId: "own",
                  waiting: people.filter(({ id }) => !inside.includes(id)),
                  guests: people.filter(({ id }) => inside.includes(id)),
                },
              };
            drawHangarPanel(ui, { ...r, h: hangarPanelHeight(state) }, state, {
              choose: (id) => {
                into = id;
                ui.invalidate();
              },
              letIn: (_, id, allowed) => {
                inside = allowed
                  ? [...inside, id]
                  : inside.filter((other) => other !== id);
                ui.invalidate();
              },
            });
          },
        },
        {
          label: "What a closed door says",
          height: 630,
          draw: (r) => {
            let { y } = r;
            for (const notice of [
              { kind: "staff-only" },
              { kind: "no-ship" },
              { kind: "no-power", way: "door" },
              { kind: "gate", reasons: ["weapon-drawn"] },
              { kind: "watch", stage: "wary" },
              { kind: "watch", stage: "warned" },
              { kind: "watch", stage: "answered" },
              { kind: "case" },
            ] as const)
              y += drawStationWayNotice(ui, { ...r, y }, notice) + 8;
          },
        },
        {
          label: "A guard says something",
          height: 3 * (WARNING_H + 8),
          draw: (r) => {
            for (const [i, warning] of (
              [
                {
                  who: "Common Watch",
                  text: "No drawn weapons here. Put it away, please.",
                  tone: "warning",
                  leftMs: 5_400,
                  ofMs: 8_000,
                },
                {
                  who: "Common Watch",
                  text: "You had your chance. We are watching you until it is away.",
                  tone: "danger",
                },
                {
                  who: "Common Watch",
                  text: "Thank you. Move along.",
                  tone: "calm",
                },
              ] as const
            ).entries())
              drawWarning(
                ui,
                { ...r, y: r.y + i * (WARNING_H + 8), h: WARNING_H },
                warning,
              );
          },
        },
        {
          label: "Answers in a talk",
          height: ANSWERS.length * 46,
          draw: (r) =>
            ANSWERS.forEach((answer, i) =>
              drawTalkChoice(
                ui,
                `gallery-answer-${i}`,
                { ...r, w: Math.min(470, r.w), y: r.y + i * 46, h: 40 },
                answer,
                i,
                { selected: !i, blocked: false, press() {} },
              ),
            ),
        },
        {
          label: "Followed quests",
          height: 196,
          draw: (r) =>
            void drawQuestTracker(ui, { ...r, w: Math.min(260, r.w) }, QUESTS),
        },
        {
          label: "The next step on a phone",
          height: 112,
          draw: (r) =>
            QUESTS.forEach((q, i) =>
              goalLine(ui, { ...r, y: r.y + i * 56, h: 52 }, q, () => {}),
            ),
        },
        {
          label: "Without a quest: what one could do in space",
          height: 80,
          draw: (r) =>
            void drawQuestTracker(ui, { ...r, w: Math.min(260, r.w) }, [
              {
                ...quest,
                ...{ id: "idea", name: "", ready: false },
                idea: true,
                steps: [
                  {
                    text: "You could cut ore in the Keystone asteroid field, 1.8 km away.",
                    done: false,
                  },
                ],
              },
            ]),
        },
        {
          label: "A quest offer",
          height: 320,
          draw: (r) =>
            drawQuestOffer(
              ui,
              "gallery-offer",
              { ...r, w: Math.min(520, r.w) },
              {
                name: "A locker without medkits",
                summary: "The last patrol emptied it. Two would do.",
                level: 1,
                repeat: "One time",
                steps: ["Bring two medkits to the quartermaster"],
                reward: REWARD,
              },
            ),
        },
        {
          label: "Somebody notices the player",
          height: 420,
          draw: (r) => {
            for (const [i, state] of (
              [
                { level: 0.2, stage: "unaware", seen: true, by: "person" },
                { level: 0.6, stage: "suspicious", seen: true, by: "camera" },
                { level: 1, stage: "alerted", seen: true, by: "drone" },
                {
                  level: 0.7,
                  stage: "alerted",
                  seen: false,
                  by: "drone",
                  reported: true,
                },
              ] as const
            ).entries()) {
              // With touch, and as the lowest line of the messages.
              drawNoticeMeter(
                ui,
                { x: r.x, y: r.y + i * 46, w: Math.min(236, r.w), h: 40 },
                state,
              );
              drawWatched(
                ui,
                {
                  ...{ right: r.x + r.w, bottom: r.y + 240 + i * 56 },
                  w: Math.min(300, r.w),
                },
                state,
              );
            }
          },
        },
        {
          label: "Somebody says something",
          height: 230,
          draw: (r) => {
            const area = { ...r, h: 230 };
            for (const [i, [text, shown]] of (
              [
                ["Hello. Everything works. Mostly.", 99],
                [
                  "If you touch it, you hold it. If you drop it, it's yours.",
                  99,
                ],
                ["They don't get cheaper if you stare.", 16],
              ] as const
            ).entries())
              drawSpeechBubble(
                ui,
                {
                  id: `gallery-${i}`,
                  text,
                  shown,
                  x: r.x + 130 + (i % 2) * Math.max(0, r.w - 260),
                  y: r.y + 110 + Math.floor(i / 2) * 100,
                },
                { bounds: area },
              );
          },
        },
        {
          label: "They have work, and they wait for a report",
          height: 60,
          draw: (r) => {
            for (const [i, ready] of [false, true].entries())
              drawWorkMark(
                ui,
                {
                  id: `gallery-${i}`,
                  ready,
                  x: r.x + 30 + i * 50,
                  y: r.y + 44,
                },
                { bounds: { ...r, h: 60 } },
              );
          },
        },
        {
          label: "What a station tells a ship that hits it, and goes on",
          height: 500,
          draw: (r) => {
            const now = performance.now();
            let { y } = r;
            const say = (notice: StationWayNotice) => {
              y += drawStationWayNotice(ui, { ...r, y }, notice) + 8;
            };
            for (const step of [1, 2, 3])
              say({
                kind: "struck",
                gate: step === 2,
                step,
                untilMs: now + 9000,
              });
            for (const [armed, hostileAtMs] of [
              [true, now + 4000],
              [true, now - 1000],
              [false, now - 1000],
            ] as const)
              say({
                kind: "attacker",
                station: "Keystone",
                armed,
                hostileAtMs,
                untilMs: now + 112_000,
              });
          },
        },
        {
          label: "What a pilot is told of a place that harms ships",
          height: 440,
          draw: (r) => {
            const now = performance.now();
            let { y } = r;
            for (const [stage, inS, failsInS] of [
              ["ahead", 20, 30],
              ["ahead", 20, Infinity],
              ["holds", 8, 0],
              ["holds", 0, 0],
              ["fails", 0, 40],
              ["fails", 0, 0],
              ["bare", 0, 0],
              ["parts", 0, 0],
              ["calm", 0, 0],
            ] as const)
              y +=
                drawStationWayNotice(
                  ui,
                  { ...r, y },
                  {
                    ...{ kind: "hazard", title: "Plasma storm", stage },
                    harm: stage === "calm" ? undefined : "plasma",
                    failsInS,
                    startsAtMs: now + inS * 1000,
                  },
                ) + 8;
          },
        },
        {
          label: "The same place when it is known, as a chip beside the name",
          height: 48,
          draw: (r) => {
            const notice: StationWayNotice = {
                ...{ kind: "hazard", title: "Dark field", stage: "calm" },
                ...{ lightning: true, startsAtMs: 0 },
              },
              known = createWayMemory();
            known.read(notice, 0);
            const chip = known.read(notice, WAY_LINE_MS);
            if (chip)
              drawWayChip(
                ui,
                { ...r, w: wayChipWidth(ui, chip), h: 34 },
                chip,
                notice,
              );
          },
        },
        {
          label: "What staff can press at a door and a gate",
          height: 90,
          draw: (r) => {
            for (const [i, kind] of (["door", "gate"] as const).entries())
              drawStationStaffButton(
                ui,
                { x: r.x, y: r.y + i * 50, w: 170, h: 40 },
                { kind, id: "gallery", shut },
                (_, next) => {
                  shut = next;
                  ui.invalidate();
                },
              );
          },
        },
      ]);
  },
};

const cargo = { aboard: 0, waiting: 0, flying: 0, stored: 2 };
const DOCKING: readonly [
  label: string,
  height: number,
  state: Partial<DockingPanelState>,
][] = [
  ["Near a station", 290, {}],
  [
    "A berth is ready, at a station with docking control",
    320,
    {
      phase: "assigned",
      control: true,
      berthId: "N2",
      approach: {
        text: "Fly down the lane to N2.",
        distanceM: 212,
        speedMs: 24,
        offsetM: 3,
      },
    },
  ],
  [
    "Docking control has the ship",
    240,
    {
      phase: "assigned",
      berthId: "N2",
      flies: "in",
      approach: { text: "", distanceM: 96, speedMs: 6, offsetM: 0 },
    },
  ],
  ["Every berth is taken", 152, { phase: "hold" }],
  ["Docked", 152, { phase: "docked", berthId: "N2" }],
  [
    "Docked, at a station with docking control",
    240,
    { phase: "docked", berthId: "N2", control: true },
  ],
  [
    "At a cargo bay, with crates aboard",
    240,
    { phase: "docked", berthId: "C1", cargo: { ...cargo, aboard: 6 } },
  ],
  [
    "At a cargo bay, unloading",
    240,
    {
      phase: "docked",
      berthId: "C1",
      cargo: { ...cargo, waiting: 4, flying: 2, wait: "Landing zone full" },
    },
  ],
  [
    "A jump drive, with Parting Shot learned",
    210,
    {
      station: "Jump drive",
      free: [],
      gate: {
        title: "Ready",
        tone: "ready",
        text: "To Waypoint. 41 l of 280 l quantum fuel.",
        command: { id: "open", text: "Start jump drive" },
        guns: true,
      },
    },
  ],
  [
    "In front of a jump gate",
    170,
    {
      station: "Jump gate",
      rangeM: 64,
      gate: {
        title: "Ready",
        tone: "ready",
        text: "Leads to another gate.",
        command: { id: "open", text: "Open the gate" },
      },
    },
  ],
];
const docking: KitPage = {
  id: "docking",
  title: "Docking",
  create: (ui) => {
    const panels = DOCKING.map(createDockingPanel);
    const place = {
      id: "moving",
      label: "Crate",
      x: 6,
      y: 1,
      w: 2,
      h: 2,
      turns: 0,
    };
    const nothing = () => {};
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Storage grid · drag the planned crate",
            height: 168,
            draw: (r: Rect) =>
              drawSlotPlan(ui, r, {
                id: "planned",
                columns: 12,
                rows: 4,
                items: [{ ...place, id: "fixed", x: 1, fixed: true }, place],
                selected: place.id,
                select: nothing,
                move: (_, x, y) => {
                  Object.assign(place, { x, y });
                  ui.invalidate();
                },
              }),
          },
          ...DOCKING.map(([label, height, state], i) => ({
            label,
            height,
            draw: (r: Rect) =>
              panels[i].draw(
                ui,
                r,
                {
                  station: "Keystone",
                  phase: "",
                  rangeM: 640,
                  free: ["N1", "N2", "P1"].map((id) => ({
                    id,
                    place: id === "P1" ? "Landing pads" : "The Wharf",
                  })),
                  berthId: "",
                  queue: 2,
                  pending: false,
                  ...state,
                },
                {
                  requestBerth: nothing,
                  cancelBerth: nothing,
                  leaveBerth: nothing,
                  dockByItself: nothing,
                  undockByItself: nothing,
                  moveCargo: nothing,
                  stopCargo: nothing,
                  useGate: nothing,
                },
                () => ui.invalidate(),
              ),
          })),
        ],
        292,
      );
  },
};

const way = (label: string, value: string): TargetReading => ({ label, value });
const TARGETS: readonly (readonly [
  label: string,
  height: number,
  kind: string,
  readings: readonly TargetReading[],
  view: Omit<TargetView, "id">,
])[] = [
  [
    "A jump gate, too far to open it",
    200,
    "Jump gate",
    [way("To go", "820 m"), way("Speed", "41 m/s"), way("Sideways", "12 m")],
    {
      note: "Come closer to the light in front of the gate.",
      rows: [
        {
          id: "gate-open",
          label: "Open the gate",
          allowed: false,
          why: "Too far away",
        },
        { id: "fly", label: "Fly to the gate", allowed: true, key: "P" },
      ],
    },
  ],
  [
    "A ship that is hostile",
    130,
    "Ship",
    [
      way("Distance", "2.4 km"),
      way("Relative speed", "—"),
      way("Bearing", "212°"),
    ],
    {
      chip: { text: "Hostile", tone: "danger" },
      rows: [{ id: "fly", label: "Fly there", allowed: true, key: "P" }],
    },
  ],
  [
    "The server said no",
    170,
    "Jump gate",
    [way("To go", "4 m"), way("Speed", "0.3 m/s"), way("Sideways", "0 m")],
    {
      chip: { text: "Ready", tone: "success" },
      error: "Another ship was faster. Wait until the gate is ready again.",
      rows: [
        { id: "gate-open", label: "Open the gate", allowed: true, key: "E" },
      ],
    },
  ],
];
const target: KitPage = {
  id: "target",
  title: "Target window",
  create:
    (ui) =>
    ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          ...TARGETS.map(([label, height, kind, readings, own], i) => ({
            label,
            height,
            draw: (r: Rect) => {
              const view = { ...own, id: `gallery-target-${i}` };
              let y = r.y;
              y += drawTargetKind(ui, { ...r, y }, kind, view);
              y += drawTargetReadings(ui, { ...r, y }, readings) + 6;
              y += drawTargetNote(ui, { ...r, y }, view) + 6;
              drawActionRows(ui, view.id, { x: r.x, y, w: r.w }, view.rows, {
                row: 34,
                gap: 6,
                outline: true,
                choose: () => {},
              });
            },
          })),
        ],
        308,
      ),
};
const CONTACTS: readonly CommsContact[] = [
  {
    id: "keystone",
    name: "Keystone",
    kind: "Station",
    icon: "station",
    range: "1.2 km",
    state: { text: "12 free berths", tone: "success" },
  },
  {
    id: "gate",
    name: "Bosona Gate",
    kind: "Jump gate to Acubens Gate",
    icon: "jump-gate",
    range: "3.8 km",
    state: { text: "In use", tone: "warning" },
  },
];
const comms: KitPage = {
  id: "comms",
  title: "Comms",
  create:
    (ui) =>
    ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Who answers, the nearest first",
            height: 112,
            draw: (r) => void drawCommsRows(ui, r, CONTACTS, () => {}),
          },
          {
            label: "Nobody",
            height: 40,
            draw: (r) => void drawCommsRows(ui, r, [], () => {}),
          },
        ],
        308,
      ),
};
const MEND: StationRepair = {
  ...{ stationId: "keystone", stationName: "Keystone", seconds: 250 },
  ...{ repairs: 9, possible: 9, possibleCredits: 1840 },
  ...{ affordable: 9, credits: 1840, short: [] },
  goods: [{ name: "alloy sheet", quantity: 86 }],
};
const bench: KitPage = {
  id: "bench-repair",
  title: "Repair at the workbench",
  create(ui) {
    const view = (more: Partial<RepairDeskView>) =>
      createRepairWindow(
        () => ({
          ...{ ship: "Wren", connected: true, pending: false },
          ...more,
        }),
        { pay: () => {}, close: () => {} },
      ).paint;
    const [damaged, busy, stopped] = [
      view({
        offer: {
          ...MEND,
          repairs: 11,
          short: ["copper cathode"],
          excluded: [
            {
              name: "Fusion reactor LG",
              count: 2,
              missing: ["copper cathode"],
            },
          ],
        },
      }),
      view({ progress: "Repair 2 of 9" }),
      view({
        report: {
          status: "Stopped",
          endedMicros: 1n,
          text: "5 of 11 repaired · 1,840 cr charged · 940 cr returned",
        },
      }),
    ];
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Partial repair",
            height: 230,
            draw: (r) => void damaged(ui, r),
          },
          { label: "Paid", height: 60, draw: (r) => void busy(ui, r) },
          {
            label: "Stopped",
            height: 60,
            draw: (r) => void stopped(ui, r),
          },
        ],
        420,
      );
  },
};
export const pages: readonly KitPage[] = [
  bench,
  drones,
  arenaPrizes,
  research,
  lift,
  docking,
  target,
  comms,
  buildLine,
];
