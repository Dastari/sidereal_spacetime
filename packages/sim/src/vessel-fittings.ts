/**
 * Wall buttons and skylights of a ship design (#2475), step by step. A button opens doors of the ship:
 * a door that has one stays shut until somebody presses it, all others stand open to everybody.
 * An airlock's command and return wires always change together.
 */
import { airlockLogic } from "@sidereal/content/prefabs/builders";
import { G } from "@sidereal/content/construction-grammar";
import {
  type LogicFacing,
  type PrefabLogic,
  type PrefabLogicDevice,
  readPrefabLogic,
  SHIP_LOGIC_LIMITS,
} from "@sidereal/content/ship-logic";
import {
  buttonApproachRect,
  deriveInterior,
  logicWallPlacement,
  mountOccupiedRects,
  placeMount,
  planRectsOverlap,
  type PrefabComponentCatalog,
  type PrefabSkylight,
  SHIP_PREFAB_LIMITS,
  type ShipPrefabDocumentV1,
  validateShipPrefab,
} from "@sidereal/content/ship-prefab";

type Doc = ShipPrefabDocumentV1;
type Point = [number, number];
export type LockSignal = "cycle" | "open_inner" | "open_outer";
export type LockCircuit = {
  id?: string;
  inner: string[];
  outer: string;
  cycleS: number;
};
export type VesselFittingCommand =
  | { do: "remove-airlock"; id: string }
  | ({ do: "airlock-doors" } & LockCircuit)
  | { do: "airlock-button"; id: string; controller: string; signal: LockSignal }
  | { do: "add-button"; at: Point; normal: LogicFacing; doors: string[] }
  | { do: "move-button"; id: string; at: Point; normal: LogicFacing }
  | { do: "button-doors"; id: string; doors: string[] }
  | { do: "take-button"; id: string }
  | { do: "add-skylight"; at: Point; size: Point }
  | { do: "move-skylight"; id: string; at: Point; size: Point }
  | { do: "take-skylight"; id: string }
  /** Only undo makes it. */
  | {
      do: "fittings";
      logic: PrefabLogic | null;
      skylights: PrefabSkylight[];
    };
export type FittingStep =
  | { document: Doc; undo: VesselFittingCommand[]; words: string }
  | { refusal: string };

export const SKYLIGHT_SIZES: readonly (readonly [number, number])[] =
  G.roof.skylightSizes;
const NOTHING: PrefabLogic = { devices: [], links: [] };

export interface ButtonDoor {
  id: string;
  /** The two rooms, or one room and the outside. */
  name: string;
  at: Point;
  a: readonly [number, number];
  b: readonly [number, number];
  rooms: readonly string[];
  /** Why no button of this kind can open it. */
  refusal?: string;
}
export interface WallButton {
  id: string;
  at: Point;
  normal: LogicFacing;
  room?: string;
  name: string;
  doors: readonly string[];
  /** Part of an airlock: it stays as it is. */
  airlock: boolean;
}
const OUTSIDE = "outside";
const doorDevice = (logic: PrefabLogic, door: string) =>
  logic.devices.find((d) => d.kind === "door" && d.door === door);
/** Devices that a controller moves or listens to. */
const ofAirlock = ({ devices, links }: PrefabLogic) => {
  const controllers = new Set(
    devices.filter((d) => d.kind === "airlock-controller").map((d) => d.id),
  );
  return new Set(
    links.flatMap(({ from, to }) =>
      controllers.has(from.device)
        ? [to.device]
        : controllers.has(to.device)
          ? [from.device]
          : [],
    ),
  );
};
const roomNames = (doc: Doc) => new Map(doc.rooms.map((r) => [r.id, r.label]));

export function buttonDoors(
  doc: Doc,
  catalog: PrefabComponentCatalog,
): ButtonDoor[] {
  const logic = doc.logic ?? NOTHING,
    fixed = ofAirlock(logic),
    names = roomNames(doc);
  return deriveInterior(doc, 0, catalog).doors.map((door) => {
    const mount = doc.mounts.find((m) => m.id === door.id),
      device = doorDevice(logic, door.id),
      sides = door.rooms.map((id) => (id && names.get(id)) || OUTSIDE);
    return {
      id: door.id,
      name: `${sides[0]} and ${sides[1]}`,
      at: [(door.a[0] + door.b[0]) / 2, (door.a[1] + door.b[1]) / 2],
      ...{ a: door.a, b: door.b },
      rooms: door.rooms.flatMap((id) => id ?? []),
      refusal:
        device && fixed.has(device.id)
          ? "The airlock works this door"
          : door.type === "door.forcefield"
            ? "A force field has no door leaves"
            : door.exterior ||
                (mount && !catalog.get(mount.component)?.dataPort)
              ? "An outer door opens only through its airlock"
              : undefined,
    };
  });
}

export function wallButtons(
  doc: Doc,
  catalog: PrefabComponentCatalog,
): WallButton[] {
  const logic = doc.logic ?? NOTHING,
    fixed = ofAirlock(logic),
    names = roomNames(doc),
    doorOf = new Map(
      logic.devices.flatMap((d) => (d.door ? [[d.id, d.door] as const] : [])),
    );
  return logic.devices.flatMap((d) => {
    if (d.kind !== "button" || !d.at || !d.normal) return [];
    const place = logicWallPlacement(doc, d, catalog),
      room = "error" in place ? undefined : (place.room ?? undefined);
    return [
      {
        ...{ id: d.id, at: d.at, normal: d.normal, room },
        name: `Button in ${(room && names.get(room)) || OUTSIDE}`,
        doors: logic.links.flatMap(({ from, to }) =>
          from.device === d.id ? (doorOf.get(to.device) ?? []) : [],
        ),
        airlock: fixed.has(d.id),
      },
    ];
  });
}

/** The nearest wall that a button fits on, on the side of the wall that was pointed at. */
export function buttonPlaceAt(
  doc: Doc,
  [x, y]: readonly [number, number],
  catalog: PrefabComponentCatalog,
): { at: Point; normal: LogicFacing } | undefined {
  const quarter = (v: number) => Math.round(v * 4) / 4,
    across = (v: number) => [Math.floor(v), Math.ceil(v)],
    tries: { at: Point; normal: LogicFacing; far: number }[] = [
      ...across(x).map((line) => ({
        at: [line, quarter(y)] as Point,
        normal: x >= line ? ("fore" as const) : ("aft" as const),
        far: Math.abs(x - line),
      })),
      ...across(y).map((line) => ({
        at: [quarter(x), line] as Point,
        normal: y >= line ? ("port" as const) : ("starboard" as const),
        far: Math.abs(y - line),
      })),
    ].sort((a, b) => a.far - b.far);
  return tries
    .filter(({ at, normal }) => {
      const place = logicWallPlacement(doc, { at, normal }, catalog);
      return !("error" in place) && place.side === "interior";
    })
    .map(({ at, normal }) => ({ at, normal }))[0];
}

/** A door with a button that people on one side cannot open. */
export function shutIn(
  doc: Doc,
  catalog: PrefabComponentCatalog,
): { door: string; room: string } | undefined {
  const buttons = wallButtons(doc, catalog).filter((b) => !b.airlock),
    names = roomNames(doc);
  for (const door of buttonDoors(doc, catalog)) {
    const own = buttons.filter((b) => b.doors.includes(door.id));
    if (!own.length) continue;
    const without = door.rooms.find((r) => !own.some((b) => b.room === r));
    if (without)
      return { door: door.name, room: names.get(without) ?? without };
  }
  return undefined;
}

const noReach = (what: string) =>
  `Nobody can reach a button there: ${what} is in the way`;

const fresh = (taken: Iterable<string>, base: string) => {
  const used = new Set(taken);
  for (let n = 1; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
};
/** The button opens exactly these doors. Doors without any button lose their drive. */
function wired(logic: PrefabLogic, button: string, doors: readonly string[]) {
  const devices: PrefabLogicDevice[] = [...logic.devices],
    links = logic.links.filter(
      ({ from, to }) => from.device !== button && to.device !== button,
    ),
    link = (from: [string, string], to: [string, string]) =>
      links.push({
        id: fresh(
          links.map((l) => l.id),
          `w.${from[0]}.${to[0]}`.slice(0, 70),
        ),
        from: { device: from[0], port: from[1] },
        to: { device: to[0], port: to[1] },
      });
  doors.forEach((door, i) => {
    let device = doorDevice({ devices, links }, door);
    if (!device) {
      device = {
        id: fresh(
          devices.map((d) => d.id),
          "door-drive",
        ),
        ...{ kind: "door" as const, door },
      };
      devices.push(device);
    }
    link([button, "pressed"], [device.id, "toggle"]);
    if (!i) link([device.id, "light"], [button, "light"]);
  });
  const driven = new Set(links.map((l) => l.to.device));
  return {
    devices: devices.filter((d) => d.kind !== "door" || driven.has(d.id)),
    links: links.filter(
      ({ from }) =>
        devices.find((d) => d.id === from.device)?.kind !== "door" ||
        driven.has(from.device),
    ),
  };
}

/** The editor names physical doors. The document wires their actuators. */
export function airlockCircuits({ logic = NOTHING }: Doc) {
  const doors = new Map(logic.devices.map((d) => [d.id, d.door]));
  return logic.devices.flatMap((d) => {
    if (d.kind !== "airlock-controller") return [];
    const connected = (port: string) =>
      logic.links.flatMap(({ from, to }) =>
        from.device === d.id && from.port === port
          ? (doors.get(to.device) ?? [])
          : [],
      );
    return [
      {
        id: d.id,
        outer: connected("outer")[0] ?? "",
        inner: connected("inner"),
        cycleS: d.cycleS ?? SHIP_LOGIC_LIMITS.cycleDefaultS,
      },
    ];
  });
}

/** Replace the door pairs together. Never let a toggle bypass an interlock or
 * make two controllers compete for a door. Keep existing button requests. */
function doorCircuit(logic: PrefabLogic, c: LockCircuit): PrefabLogic | string {
  const { devices, links } = logic;
  const id =
    c.id ??
    fresh(
      devices.map((d) => d.id),
      "airlock",
    );
  if (
    c.id &&
    !devices.some((d) => d.id === id && d.kind === "airlock-controller")
  )
    return "That controller is gone";
  const next = devices.filter((d) => d.id !== id);
  const keep = links.filter(
    (l) =>
      !(l.from.device === id && ["inner", "outer"].includes(l.from.port)) &&
      !(l.to.device === id && l.to.port.includes("state")),
  );
  const actuator = (door: string) => {
    const old = doorDevice(logic, door);
    if (old) return old.id;
    const device = fresh(
      next.map((d) => d.id),
      "door-drive",
    );
    next.push({ kind: "door", door, id: device });
    return device;
  };
  const inner = c.inner.map(actuator),
    outer = actuator(c.outer);
  const chosen = new Set([...inner, outer]);
  if (keep.some((l) => chosen.has(l.to.device)))
    return "Disconnect the other controls on that door first";
  next.push({ id, kind: "airlock-controller", cycleS: c.cycleS });
  for (const pair of airlockLogic(id, inner, outer, []))
    keep.push({
      ...pair,
      id: fresh(
        keep.map((l) => l.id),
        "lock-wire",
      ),
    });
  const used = new Set(keep.flatMap((l) => [l.from.device, l.to.device]));
  return {
    devices: next.filter(
      (d) =>
        d.kind !== "door" ||
        used.has(d.id) ||
        !links.some((l) => l.from.device === d.id && l.to.device === id),
    ),
    links: keep,
  };
}

export function editFittings(
  doc: Doc,
  command: VesselFittingCommand,
  catalog: PrefabComponentCatalog,
): FittingStep {
  const logic = doc.logic ?? NOTHING,
    { skylights } = doc,
    undo: VesselFittingCommand[] = [
      { do: "fittings", logic: doc.logic ?? null, skylights },
    ];
  const withButtons = (next: PrefabLogic | null): Doc => {
    const { logic: _, ...rest } = doc;
    return next?.devices.length ? { ...rest, logic: next } : rest;
  };
  /** A step may not bring a fault that was not there before. */
  const done = (document: Doc, words: string): FittingStep => {
    const faults = (d: Doc) =>
        validateShipPrefab(d, catalog)
          .filter((i) => i.severity === "error")
          .map(({ code, message }) => ({
            key: code + message,
            message:
              code === "fixture.button"
                ? noReach("furniture")
                : code === "room.cargo-obstruction" &&
                    command.do.endsWith("-button")
                  ? noReach("the cargo grid")
                  : message,
          })),
      before = new Set(faults(doc).map(({ key }) => key)),
      fault = faults(document).find(({ key }) => !before.has(key));
    return fault ? { refusal: fault.message } : { document, undo, words };
  };
  if (command.do === "fittings")
    return {
      document: { ...withButtons(command.logic), skylights: command.skylights },
      ...{ undo, words: "Buttons and skylights as before" },
    };
  if (command.do === "remove-airlock") {
    if (!airlockCircuits(doc).some((l) => l.id === command.id))
      return { refusal: "That controller is gone" };
    const links = logic.links.filter(
      (l) => l.from.device !== command.id && l.to.device !== command.id,
    );
    const released = new Set(
      logic.links
        .filter((l) => l.from.device === command.id && l.to.port === "command")
        .map((l) => l.to.device),
    );
    for (const l of links) {
      released.delete(l.from.device);
      released.delete(l.to.device);
    }
    const devices = logic.devices.filter(
      (d) => d.id !== command.id && !released.has(d.id),
    );
    return done(
      withButtons({ devices, links }),
      "Removed an airlock controller",
    );
  }
  if (command.do === "airlock-doors") {
    const old = airlockCircuits(doc).find((l) => l.id === command.id);
    if (
      old &&
      old.outer === command.outer &&
      old.inner.length === command.inner.length &&
      old.inner.every((door, i) => door === command.inner[i])
    ) {
      if (old.cycleS === command.cycleS)
        return { refusal: "That airlock already has these settings" };
      const devices = logic.devices.map((d) =>
        d.id === old.id ? { ...d, cycleS: command.cycleS } : d,
      );
      return done(withButtons({ ...logic, devices }), "Changed airlock timing");
    }
    const next = doorCircuit(logic, command);
    if (typeof next === "string") return { refusal: next };
    return done(
      withButtons(readPrefabLogic(next)),
      command.id ? "Changed airlock controls" : "Wired an airlock controller",
    );
  }
  if (command.do === "airlock-button") {
    if (!logic.devices.some((d) => d.kind === "button" && d.id === command.id))
      return { refusal: "That button is gone" };
    if (
      !logic.devices.some(
        (d) => d.kind === "airlock-controller" && d.id === command.controller,
      )
    )
      return { refusal: "That controller is gone" };
    const next = wired(logic, command.id, []);
    const wire = (a: string, b: string, out: string, input: string) =>
      next.links.push({
        id: fresh(
          next.links.map((l) => l.id),
          "button-wire",
        ),
        from: { device: a, port: out },
        to: { device: b, port: input },
      });
    wire(command.id, command.controller, "pressed", command.signal);
    wire(command.controller, command.id, "light", "light");
    return done(
      withButtons(readPrefabLogic(next)),
      "Connected a button to the airlock",
    );
  }
  const buttons = wallButtons(doc, catalog),
    button = "id" in command && buttons.find((b) => b.id === command.id),
    names = new Map(buttonDoors(doc, catalog).map((d) => [d.id, d]));
  if (
    command.do === "take-button" ||
    command.do === "move-button" ||
    command.do === "button-doors"
  ) {
    if (!button) return { refusal: "That button is gone" };
    if (
      button.airlock &&
      !(command.do === "button-doors" && !command.doors.length)
    )
      return { refusal: "This button belongs to the airlock and stays" };
  }
  if (command.do === "add-button" || command.do === "button-doors") {
    const closed = command.doors
      .map((id) => names.get(id))
      .find((d) => !d || d.refusal);
    if (closed?.refusal) return { refusal: closed.refusal };
    if (command.doors.some((id) => !names.has(id)))
      return { refusal: "That door is gone" };
  }
  if (command.do === "add-button" || command.do === "move-button") {
    const place = logicWallPlacement(doc, command, catalog);
    if ("error" in place) return { refusal: `A button ${place.error}` };
    if (place.side !== "interior")
      return { refusal: "A button goes on a wall inside the ship" };
    if (
      buttons.some(
        (b) =>
          b.id !== ("id" in command ? command.id : "") &&
          b.normal === command.normal &&
          Math.hypot(b.at[0] - command.at[0], b.at[1] - command.at[1]) < 0.5,
      )
    )
      return { refusal: "Another button is there" };
    // A hand's width may stand over the edge; beside a wall that is another room.
    const stand = buttonApproachRect(place),
      inWay = doc.mounts.find((m) => {
        const part = catalog.get(m.component);
        return (
          m.attach === "interior" &&
          part &&
          mountOccupiedRects(placeMount(m, part, [], doc)).some((r) =>
            planRectsOverlap(stand, r, 0.1),
          )
        );
      });
    if (inWay)
      return {
        refusal: noReach(catalog.get(inWay.component)!.label),
      };
  }
  switch (command.do) {
    case "add-button": {
      if (logic.devices.length + 2 > SHIP_LOGIC_LIMITS.devices)
        return { refusal: "This ship has as many buttons as it can hold" };
      const id = fresh(
          logic.devices.map((d) => d.id),
          "wall-button",
        ),
        { at, normal } = command;
      return done(
        withButtons(
          wired(
            {
              devices: [...logic.devices, { id, kind: "button", at, normal }],
              links: logic.links,
            },
            id,
            command.doors,
          ),
        ),
        "Added a wall button",
      );
    }
    case "move-button":
      return done(
        withButtons({
          devices: logic.devices.map((d) =>
            d.id === command.id
              ? { ...d, at: command.at, normal: command.normal }
              : d,
          ),
          links: logic.links,
        }),
        "Moved a wall button",
      );
    case "button-doors":
      return done(
        withButtons(wired(logic, command.id, command.doors)),
        command.doors.length
          ? "Changed what a wall button opens"
          : "A wall button opens nothing now",
      );
    case "take-button": {
      const { devices, links } = wired(logic, command.id, []);
      return done(
        withButtons({
          devices: devices.filter((d) => d.id !== command.id),
          links,
        }),
        "Took out a wall button",
      );
    }
    case "take-skylight":
      return skylights.some((s) => s.id === command.id)
        ? done(
            { ...doc, skylights: skylights.filter((s) => s.id !== command.id) },
            "Took out a skylight",
          )
        : { refusal: "That skylight is gone" };
    case "add-skylight":
    case "move-skylight": {
      const { at, size } = command,
        old = command.do === "move-skylight" ? command.id : undefined;
      if (!SKYLIGHT_SIZES.some(([w, d]) => w === size[0] && d === size[1]))
        return { refusal: "A skylight is 2 by 3 metres" };
      if (old ? !skylights.some((s) => s.id === old) : false)
        return { refusal: "That skylight is gone" };
      if (!old && skylights.length >= SHIP_PREFAB_LIMITS.skylights)
        return { refusal: "This roof has as many skylights as it can hold" };
      if (
        skylights.some(
          (s) =>
            s.id !== old &&
            s.at[0] < at[0] + size[0] &&
            at[0] < s.at[0] + s.size[0] &&
            s.at[1] < at[1] + size[1] &&
            at[1] < s.at[1] + s.size[1],
        )
      )
        return { refusal: "Another skylight is there" };
      return done(
        {
          ...doc,
          skylights: old
            ? skylights.map((s) => (s.id === old ? { id: old, at, size } : s))
            : [
                ...skylights,
                {
                  id: fresh(
                    skylights.map((s) => s.id),
                    "skylight",
                  ),
                  ...{ at, size },
                },
              ],
        },
        old ? "Moved a skylight" : "Added a skylight",
      );
    }
  }
}

/** Undefined: another kind of step. Throws for one that cannot be read. */
export function readFittingCommand(
  value: unknown,
): VesselFittingCommand | undefined {
  const [c, more] = Array.isArray(value) ? (value as unknown[]) : [];
  if (more !== undefined || !c || typeof c !== "object") return undefined;
  const v = c as Record<string, unknown>,
    wrong = (): never => {
      throw new Error("That step cannot be read");
    },
    text = (x: unknown) =>
      typeof x === "string" && x.length > 0 && x.length <= 100 ? x : wrong(),
    point = (x: unknown): Point =>
      Array.isArray(x) &&
      x.length === 2 &&
      x.every((n) => typeof n === "number" && Math.abs(n) <= 128)
        ? [x[0] as number, x[1] as number]
        : wrong(),
    normal = (): LogicFacing =>
      ["fore", "aft", "port", "starboard"].includes(v.normal as string)
        ? (v.normal as LogicFacing)
        : wrong(),
    doors = () =>
      Array.isArray(v.doors) && v.doors.length <= 8
        ? [...new Set(v.doors.map(text))]
        : wrong();
  switch (v.do) {
    case "remove-airlock":
      return { do: v.do, id: text(v.id) };
    case "airlock-button":
      if (
        v.signal !== "cycle" &&
        v.signal !== "open_inner" &&
        v.signal !== "open_outer"
      )
        return wrong();
      return {
        do: v.do,
        id: text(v.id),
        controller: text(v.controller),
        signal: v.signal,
      };
    case "airlock-doors": {
      if (
        !Array.isArray(v.inner) ||
        v.inner.length < 1 ||
        v.inner.length > 4 ||
        new Set(v.inner).size !== v.inner.length ||
        v.inner.includes(v.outer) ||
        typeof v.cycleS !== "number" ||
        !Number.isInteger(v.cycleS * 10) ||
        v.cycleS < SHIP_LOGIC_LIMITS.cycleMinS ||
        v.cycleS > SHIP_LOGIC_LIMITS.cycleMaxS
      )
        return wrong();
      return {
        do: v.do,
        ...(v.id === undefined ? {} : { id: text(v.id) }),
        inner: v.inner.map(text),
        outer: text(v.outer),
        cycleS: v.cycleS,
      };
    }
    case "add-button":
      return {
        do: v.do,
        at: point(v.at),
        normal: normal(),
        doors: doors(),
      };
    case "move-button":
      return {
        do: v.do,
        id: text(v.id),
        at: point(v.at),
        normal: normal(),
      };
    case "button-doors":
      return { do: v.do, id: text(v.id), doors: doors() };
    case "take-button":
    case "take-skylight":
      return { do: v.do, id: text(v.id) };
    case "add-skylight":
      return { do: v.do, at: point(v.at), size: point(v.size) };
    case "move-skylight":
      return {
        do: v.do,
        id: text(v.id),
        at: point(v.at),
        size: point(v.size),
      };
    case "fittings":
      // The reader of the design looks at the skylights again.
      return {
        do: v.do,
        logic: v.logic === null ? null : readPrefabLogic(v.logic),
        skylights: Array.isArray(v.skylights)
          ? (v.skylights as PrefabSkylight[])
          : wrong(),
      };
  }
  return undefined;
}
