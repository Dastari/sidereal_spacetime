/**
 * Station draft helpers for the shared Vessels room (#876): stats cards, live
 * validation checks, and editable property groups for rooms, doors, and
 * non-service fixtures.
 */
import { furnishOf } from "@sidereal/sim/station-structure";
import { stationPieceRows } from "@sidereal/content/station-things";
import { nameText } from "@sidereal/canvas-ui/kit";
import { workChoices, sectionOf } from "@sidereal/sim/station-work";
import type {
  StationPlanPick,
  VesselCheckLine,
  VesselStatCard,
} from "@sidereal/canvas-ui/developer";
import type { PropertyGroup } from "@sidereal/canvas-ui/kit";
import {
  hasDockingControl,
  type StationRoom,
  type StationDoorKind,
  type StationPlan,
} from "@sidereal/content/station-plan";
import {
  formatStationRevision,
  isServiceFixture,
  stationDoorName,
  stationFixtureKindLabel,
  stationProtectedIds,
  stationWingName,
  validateStationDraft,
  type StationCommand,
  type StationDraftDetail,
} from "@sidereal/sim/station-draft";
import { isAddedWing, WING_TURN, wingTurn } from "@sidereal/sim/station-wings";

export type StationSelection = StationPlanPick;

const DOOR_KIND_OPTIONS: readonly { value: StationDoorKind; label: string }[] =
  [
    { value: "arch", label: "Arch (open)" },
    { value: "sliding", label: "Sliding" },
    { value: "glass", label: "Glass" },
    { value: "counter", label: "Counter" },
    { value: "staff", label: "Staff" },
    { value: "cargo", label: "Cargo" },
    { value: "blast", label: "Blast" },
    { value: "airlock", label: "Airlock" },
    { value: "window", label: "Window" },
  ];

export function checksForStation(
  plan: StationPlan,
  baseline?: StationPlan,
): VesselCheckLine[] {
  return validateStationDraft(plan, baseline).map((p, idx) => ({
    id: `${p.code}-${idx}`,
    severity: p.severity ?? "error",
    text: p.text,
    piece: p.piece,
  }));
}

export function stationSummaryText(plan: StationPlan): string {
  const nonService = plan.fixtures.filter((f) => !isServiceFixture(f)).length;
  return `${plan.rooms.length} rooms · ${plan.doors.length} doors · ${nonService} props · ${plan.berths.length} berths`;
}

export function statsCardsForStation(
  plan: StationPlan,
  baseline?: StationPlan,
): VesselStatCard[] {
  const decks = new Set(plan.wings.flatMap((w) => w.decks)).size;
  const nonService = plan.fixtures.filter((f) => !isServiceFixture(f)).length;
  const baseNonService = baseline
    ? baseline.fixtures.filter((f) => !isServiceFixture(f)).length
    : nonService;
  const delta = (now: number, prev: number | undefined) => {
    if (prev === undefined || now === prev) return undefined;
    return `${now > prev ? "+" : ""}${now - prev}`;
  };
  return [
    {
      id: "rooms",
      label: "Rooms",
      value: String(plan.rooms.length),
      delta: delta(plan.rooms.length, baseline?.rooms.length),
    },
    {
      id: "doors",
      label: "Doors",
      value: String(plan.doors.length),
      delta: delta(plan.doors.length, baseline?.doors.length),
    },
    {
      id: "fixtures",
      label: "Editable props",
      value: String(nonService),
      delta: delta(nonService, baseline ? baseNonService : undefined),
    },
    {
      id: "berths",
      label: "Berths",
      value: String(plan.berths.length),
    },
    {
      id: "decks",
      label: "Decks",
      value: String(decks),
    },
    {
      id: "wings",
      label: "Wings",
      value: String(plan.wings.length),
    },
  ];
}

export function stationPropertyGroups(
  plan: StationPlan,
  detail: StationDraftDetail,
  isDraft: boolean,
  selection: StationSelection | undefined,
  commit: (commands: readonly StationCommand[]) => void,
  disabled: boolean,
  baseline?: StationPlan,
  sourceLabel?: string,
): PropertyGroup[] {
  const groups: PropertyGroup[] = [];
  const prot = stationProtectedIds(plan, baseline ?? plan);

  if (selection?.kind === "room") {
    const room = plan.rooms.find((r) => r.id === selection.id);
    if (room) {
      const entry = (id: string, patch: { method?: string; grade?: number }) =>
        commit([
          {
            do: "set-room",
            id: room.id,
            patch: {
              entries: {
                ...room.entries,
                [id]: { method: "All", ...room.entries?.[id], ...patch },
              },
            },
          },
        ]);
      const ways = (id: string) => ({
        id: "methods-" + id,
        label: "Ways in",
        kind: "choice" as const,
        value: room.entries?.[id]?.method ?? "All",
        disabled,
        options: ["All", "Credentials", "Tools", "Rights"].map((v) => ({
          value: v,
          label: v,
        })),
        onChange: (method: string) => entry(id, { method }),
      });
      const guarded = prot.rooms.has(room.id);
      const widthM = room.rect[2] - room.rect[0];
      const depthM = room.rect[3] - room.rect[1];
      groups.push({
        id: "station-room",
        title: `Room · ${room.name}`,
        fields: isDraft
          ? [
              {
                id: "room-name",
                label: "Name",
                kind: "text",
                value: room.name,
                max: 64,
                disabled,
                onChange: (value) => {
                  const trimmed = value.trim();
                  if (trimmed && trimmed !== room.name)
                    commit([
                      { do: "set-room", id: room.id, patch: { name: trimmed } },
                    ]);
                },
              },
              {
                id: "room-code",
                label: "Door code",
                kind: "text",
                value: room.code,
                max: 24,
                disabled,
                onChange: (value) => {
                  const trimmed = value.trim();
                  if (trimmed && trimmed !== room.code)
                    commit([
                      { do: "set-room", id: room.id, patch: { code: trimmed } },
                    ]);
                },
              },
              {
                id: "room-access",
                label: "Access",
                kind: "choice",
                value: room.area ?? room.access,
                disabled,
                options: [
                  { value: "public", label: "Public" },
                  { value: "private", label: "Private" },
                  { value: "restricted", label: "Restricted" },
                  { value: "staff", label: "Staff lock" },
                ],
                onChange: (value) => {
                  if (value !== (room.area ?? room.access))
                    commit([
                      {
                        do: "set-room",
                        id: room.id,
                        patch: {
                          access: value === "public" ? "public" : "staff",
                          area:
                            value === "staff"
                              ? null
                              : (value as StationRoom["area"]),
                        },
                      },
                    ]);
                },
              },
              {
                id: "grade",
                kind: "choice",
                label: "Lock grade",
                value: String(
                  room.lockGrade ?? (room.area === "restricted" ? 3 : 1),
                ),
                disabled,
                options: [1, 2, 3, 4, 5].map((n) => ({
                  value: String(n),
                  label: String(n),
                })),
                onChange: (value) =>
                  commit([
                    {
                      do: "set-room",
                      id: room.id,
                      patch: { lockGrade: Number(value) },
                    },
                  ]),
              },
              ...plan.doors
                .filter(
                  (d) =>
                    [d.a, d.b].includes(room.id) &&
                    !["arch", "airlock", "counter"].includes(d.kind) &&
                    !!room.area &&
                    room.area !== "public",
                )
                .flatMap(({ id }) => [
                  {
                    id: "door-grade-" + id,
                    kind: "choice" as const,
                    label: id + " grade",
                    value: String(
                      room.entries?.[id]?.grade ??
                        room.lockGrade ??
                        (room.area === "restricted" ? 3 : 1),
                    ),
                    disabled,
                    options: [1, 2, 3, 4].map((n) => ({
                      value: String(n),
                      label: String(n),
                    })),
                    onChange: (v: string) => entry(id, { grade: Number(v) }),
                  },
                  ways(id),
                ]),
              ...stationPieceRows(furnishOf(plan), room.id)
                .filter(({ row }) => row[0].startsWith("locker."))
                .flatMap(({ id }, i) => {
                  const c = room.lockers?.[id] ?? { grade: 0, stock: "tool" };
                  const update = (patch: Partial<typeof c>) => {
                    const lockers = {
                      ...room.lockers,
                      [id]: { ...c, ...patch },
                    };
                    if (!lockers[id].grade) delete lockers[id];
                    commit([
                      { do: "set-room", id: room.id, patch: { lockers } },
                    ]);
                  };
                  return [
                    ways(id),
                    {
                      id: "grade-" + id,
                      kind: "choice" as const,
                      label: "Locker " + (i + 1) + " grade",
                      value: String(c.grade),
                      disabled,
                      options: [0, 1, 2, 3, 4, 5].map((n) => ({
                        value: String(n),
                        label: n === 0 ? "Off" : n === 5 ? "Vault" : String(n),
                      })),
                      onChange: (v: string) => update({ grade: Number(v) }),
                    },
                    {
                      id: "stock-" + id,
                      kind: "choice" as const,
                      label: "First stock",
                      value: c.stock,
                      disabled: disabled || !c.grade,
                      options: ["tool", "sidearm", "medical", "ammo"].map(
                        (v) => ({ value: v, label: v }),
                      ),
                      onChange: (stock: string) => update({ stock }),
                    },
                  ];
                }),
              ...stationPieceRows(furnishOf(plan), room.id)
                .filter(({ row }) =>
                  /^(top\.(monitor|terminal)|screen\.wall\.)/.test(row[0]),
                )
                .flatMap(({ id }, i) => {
                  const c = room.computers?.[id] ?? {
                    grade: 2,
                    controls: "All",
                  };
                  const update = (patch: Partial<typeof c>) =>
                    commit([
                      {
                        do: "set-room",
                        id: room.id,
                        patch: {
                          computers: {
                            ...room.computers,
                            [id]: { ...c, ...patch },
                          },
                        },
                      },
                    ]);
                  return [
                    ways(id),
                    {
                      id: "grade-" + id,
                      kind: "choice" as const,
                      label: "Screen " + (i + 1) + " grade",
                      value: String(c.grade),
                      disabled,
                      options: [1, 2, 3, 4].map((n) => ({
                        value: String(n),
                        label: String(n),
                      })),
                      onChange: (v: string) => update({ grade: Number(v) }),
                    },
                    {
                      id: "controls-" + id,
                      kind: "choice" as const,
                      label: "Controls",
                      value: c.controls,
                      disabled,
                      options: ["All", "Doors", "Systems", "Messages"].map(
                        (v) => ({ value: v, label: v }),
                      ),
                      onChange: (controls: string) => update({ controls }),
                    },
                  ];
                }),
              ...(["jobId", "questId"] as const).map((k) => ({
                id: k,
                kind: "text" as const,
                label: k === "jobId" ? "Job pass" : "Quest pass",
                value: room[k] ?? "",
                disabled,
                max: 80,
                onChange: (value: string) =>
                  commit([
                    {
                      do: "set-room",
                      id: room.id,
                      patch: { [k]: value.trim() },
                    },
                  ]),
              })),
              {
                id: "room-line",
                label: "Line inside",
                kind: "choice",
                value: String(room.lineM ?? 2),
                options: [1, 2, 3, 4].map((m) => ({
                  value: String(m),
                  label: m + " m",
                })),
                disabled: disabled || !room.area || room.area === "public",
                onChange: (value) =>
                  commit([
                    {
                      do: "set-room",
                      id: room.id,
                      patch: { lineM: Number(value) },
                    },
                  ]),
              },
              {
                id: "room-glass",
                label: "Glass view",
                kind: "choice",
                value: room.glassMode ?? "glow",
                disabled,
                options: [
                  { value: "glow", label: "Glow" },
                  { value: "open", label: "Open" },
                ],
                onChange: (value) => {
                  if (value !== (room.glassMode ?? "glow"))
                    commit([
                      {
                        do: "set-room",
                        id: room.id,
                        patch: { glassMode: value as "glow" | "open" },
                      },
                    ]);
                },
              },
              {
                id: "room-roof",
                label: "Glass roof",
                kind: "toggle",
                value: room.roof === "glass",
                disabled,
                onChange: (on) =>
                  commit([
                    {
                      do: "set-room",
                      id: room.id,
                      patch: { roof: on ? "glass" : undefined },
                    },
                  ]),
              },
              {
                id: "room-size",
                label: "Size",
                kind: "fact",
                value: `${widthM} × ${depthM} m · Deck ${room.deck}`,
              },
              {
                id: "room-id",
                label: "Plan ID",
                kind: "fact",
                value: guarded ? `${room.id} · kept for live station` : room.id,
              },
            ]
          : [
              {
                id: "room-name",
                label: "Name",
                kind: "fact",
                value: room.name,
              },
              {
                id: "room-code",
                label: "Door code",
                kind: "fact",
                value: room.code,
              },
              {
                id: "room-access",
                label: "Access",
                kind: "fact",
                value: room.area ?? room.access,
              },
              {
                id: "room-size",
                label: "Size",
                kind: "fact",
                value: `${widthM} × ${depthM} m · Deck ${room.deck}`,
              },
              {
                id: "room-id",
                label: "Plan ID",
                kind: "fact",
                value: room.id,
              },
            ],
      });
    }
    const turn =
      room && isAddedWing({ id: room.wing })
        ? wingTurn(plan, room.wing)?.turnDeg
        : undefined;
    if (room && turn !== undefined)
      groups.push({
        id: "station-wing",
        title: `Wing · ${stationWingName(plan, room.wing)}`,
        fields: [
          isDraft
            ? {
                kind: "number",
                ...{ id: "wing-turn", label: "Turn" },
                ...{ value: turn, min: WING_TURN[0], max: WING_TURN[1] },
                ...{ step: 5, unit: "°", disabled },
                onChange: (turnDeg) =>
                  commit([{ do: "turn-wing", id: room.wing, turnDeg }]),
              }
            : {
                kind: "fact",
                ...{ id: "wing-turn", label: "Turn" },
                value: `${turn}°`,
              },
        ],
      });
  } else if (selection?.kind === "door") {
    const door = plan.doors.find((d) => d.id === selection.id);
    if (door) {
      const joinsLabel = stationDoorName(plan, door);
      const guarded = prot.doors.has(door.id);
      groups.push({
        id: "station-door",
        title: `Door · ${joinsLabel}`,
        fields: isDraft
          ? [
              {
                id: "door-kind",
                label: "Kind",
                kind: "choice",
                value: door.kind,
                disabled,
                options: DOOR_KIND_OPTIONS,
                onChange: (value) => {
                  if (value !== door.kind)
                    commit([
                      {
                        do: "set-door",
                        id: door.id,
                        patch: { kind: value as StationDoorKind },
                      },
                    ]);
                },
              },
              {
                id: "door-glazed",
                label: "Glazed leaves",
                kind: "toggle",
                value: !!door.glazed,
                disabled,
                onChange: (glazed) =>
                  commit([{ do: "set-door", id: door.id, patch: { glazed } }]),
              },
              {
                id: "door-width",
                label: "Width",
                kind: "number",
                value: door.width,
                min: 1,
                max: 12,
                step: 1,
                unit: "m",
                disabled,
                onChange: (width) =>
                  commit([{ do: "set-door", id: door.id, patch: { width } }]),
              },
              {
                id: "door-id",
                label: "Plan ID",
                kind: "fact",
                value: guarded ? `${door.id} · kept for live doors` : door.id,
              },
            ]
          : [
              {
                id: "door-kind",
                label: "Kind",
                kind: "fact",
                value:
                  DOOR_KIND_OPTIONS.find((o) => o.value === door.kind)?.label ??
                  door.kind,
              },
              {
                id: "door-width",
                label: "Width",
                kind: "fact",
                value: `${door.width} m`,
              },
              {
                id: "door-rooms",
                label: "Joins",
                kind: "fact",
                value: joinsLabel,
              },
              {
                id: "door-id",
                label: "Plan ID",
                kind: "fact",
                value: door.id,
              },
            ],
      });
    }
  } else if (selection?.kind === "fixture") {
    const fix = plan.fixtures.find((f) => f.id === selection.id);
    if (fix) {
      const locked = prot.fixtures.has(fix.id) || isServiceFixture(fix);
      const room = plan.rooms.find((r) => r.id === fix.room);
      const choice =
        room &&
        fix.connection &&
        workChoices(plan, room).find(
          (c) => c.target === fix.connection && c.kind === fix.kind,
        );
      const kindLabel = choice
        ? nameText(choice.label)
        : stationFixtureKindLabel(fix.kind);
      if (choice)
        groups.push({
          id: "station-work",
          title: "Connections",
          fields: [
            {
              id: "work-service",
              label: "Service",
              kind: "fact",
              value: nameText(choice.detail),
            },
            {
              id: "work-power",
              label: "Power",
              kind: "fact",
              value: nameText(
                sectionOf(plan, fix.room)?.name ?? "No switchboard",
              ),
            },
          ],
        });
      const roomName =
        plan.rooms.find((r) => r.id === fix.room)?.name ?? fix.room;
      groups.push({
        id: "station-fixture",
        title: fix.text ? `${kindLabel} · ${fix.text}` : kindLabel,
        fields:
          isDraft && !locked
            ? [
                {
                  id: "fix-text",
                  label: "Label",
                  kind: "text",
                  value: fix.text ?? "",
                  max: 64,
                  disabled,
                  onChange: (text) =>
                    commit([
                      {
                        do: "set-fixture",
                        id: fix.id,
                        patch: { text: text.trim() || undefined },
                      },
                    ]),
                },
                {
                  id: "fix-x",
                  label: "X",
                  kind: "number",
                  value: fix.at[0],
                  step: 0.5,
                  unit: "m",
                  disabled,
                  onChange: (x) =>
                    commit([
                      {
                        do: "set-fixture",
                        id: fix.id,
                        patch: { at: [x, fix.at[1]] },
                      },
                    ]),
                },
                {
                  id: "fix-y",
                  label: "Y",
                  kind: "number",
                  value: fix.at[1],
                  step: 0.5,
                  unit: "m",
                  disabled,
                  onChange: (y) =>
                    commit([
                      {
                        do: "set-fixture",
                        id: fix.id,
                        patch: { at: [fix.at[0], y] },
                      },
                    ]),
                },
                {
                  id: "fix-rot",
                  label: "Turn",
                  kind: "number",
                  value: fix.rotationDeg,
                  min: -360,
                  max: 360,
                  step: choice ? 90 : 15,
                  unit: "°",
                  disabled,
                  onChange: (rotationDeg) =>
                    commit([
                      {
                        do: "set-fixture",
                        id: fix.id,
                        patch: { rotationDeg },
                      },
                    ]),
                },
                {
                  id: "fix-room",
                  label: "Room",
                  kind: "fact",
                  value: roomName,
                },
                {
                  id: "fix-id",
                  label: "Plan ID",
                  kind: "fact",
                  value: fix.id,
                },
              ]
            : [
                {
                  id: "fix-kind",
                  label: "Kind",
                  kind: "fact",
                  value: kindLabel,
                },
                {
                  id: "fix-room",
                  label: "Room",
                  kind: "fact",
                  value: roomName,
                },
                {
                  id: "fix-pos",
                  label: "Position",
                  kind: "fact",
                  value: `${fix.at[0].toFixed(1)}, ${fix.at[1].toFixed(1)} m`,
                },
                ...(locked
                  ? [
                      {
                        id: "fix-owner",
                        label: "Managed by",
                        kind: "fact" as const,
                        value: "Station services (read-only here)",
                      },
                    ]
                  : []),
                {
                  id: "fix-id",
                  label: "Plan ID",
                  kind: "fact",
                  value: fix.id,
                },
              ],
      });
    }
  }

  const dockingControl = hasDockingControl(plan);
  groups.push({
    id: "station-services",
    title: "Services",
    fields: [
      isDraft
        ? {
            id: "docking-control",
            label: "Docking control",
            kind: "toggle",
            value: dockingControl,
            disabled,
            onChange: (on) =>
              commit([{ do: "set-services", dockingControl: on }]),
          }
        : {
            id: "docking-control",
            label: "Docking control",
            kind: "fact",
            value: dockingControl ? "Docks ships that ask" : "None",
          },
    ],
  });
  groups.push({
    id: "station-plan",
    title: "Station plan",
    fields: [
      { id: "plan-id", label: "Plan ID", kind: "fact", value: plan.id },
      {
        id: "plan-rev",
        label: "Revision",
        kind: "fact",
        value: formatStationRevision(plan.revision),
      },
      {
        id: "plan-prot",
        label: "Live links",
        kind: "fact",
        value: `${prot.rooms.size} rooms · ${prot.doors.size} doors`,
      },
      ...(isDraft
        ? [
            {
              id: "plan-from",
              label: "Based on",
              kind: "fact" as const,
              value: sourceLabel ?? (detail.from || "Imported file"),
            },
            {
              id: "plan-drev",
              label: "Draft rev",
              kind: "fact" as const,
              value: `${detail.revision}${detail.by ? ` · ${detail.by}` : ""}`,
            },
          ]
        : []),
    ],
  });

  return groups;
}
