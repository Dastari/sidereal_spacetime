import {
  isSideGun,
  mountTileRequired,
} from "@sidereal/content/ship-mount-tiles";
import {
  deriveInterior,
  fixtureDesignTexels,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { cabinPiece } from "@sidereal/content/cabin-furniture";
import { nameText } from "@sidereal/canvas-ui/kit";
import { fastShipBuildProblems } from "@sidereal/sim/ship-build-check";
import {
  canPlace,
  carriedPieces,
  editVessel,
  engineSockets,
  hasEngineSocket,
  hasSideGunSlot,
  hullAddCandidates,
  hullRemoveCandidates,
  hullTileReason,
  PLAYER_PROFILE,
  sideGunArcClearance,
  sideGunSlots,
  snapEngine,
  snapPiece,
  snapSideGun,
  vesselPieceName,
  vesselPieces,
  type EngineSocket,
  type SideGunArcClearance,
  type SideGunSlot,
  type Turn,
  type VesselCommand,
  type VesselPiece,
  type VesselProblem,
  type VesselProfile,
} from "@sidereal/sim/vessel-edit";

export const HULL_ADD_TOOL = "__hull-add__";
export const HULL_REMOVE_TOOL = "__hull-remove__";
export const isHullTool = (what: string) =>
  what === HULL_ADD_TOOL || what === HULL_REMOVE_TOOL;

const TURNS: readonly Turn[] = ["fore", "port", "aft", "starboard"];
interface Step {
  readonly label: string;
  readonly forward: VesselCommand[];
  readonly back: VesselCommand[];
}
/** Steps that somebody else keeps, such as the drafts of developer mode: the window shows a step at
 * once, and the keeper answers with `take`. */
export interface DesignKeeper {
  readonly commit: (commands: readonly VesselCommand[]) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  /** What undo and redo would do; undefined when there is nothing. */
  readonly undoLabel: () => string | undefined;
  readonly redoLabel: () => string | undefined;
}
export interface HeldPiece {
  readonly id: string;
  readonly what: string;
  readonly turn: Turn;
  /** It stood in the ship before. */
  readonly from?: VesselPiece;
}

/** The design somebody works on (#985). It lives in this window only: the ship changes when the
 * server accepts the order. */
export function createShipDesign(
  original: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  /** What may be changed. The server has its own copy. */
  profile: VesselProfile = PLAYER_PROFILE,
  keeper?: DesignKeeper,
) {
  let ship = original,
    pieces = vesselPieces(ship, catalog),
    problems: readonly VesselProblem[] = [],
    done: Step[] = [],
    undone: Step[] = [],
    selected: string | undefined,
    held: HeldPiece | undefined,
    swapping: { id: string; fits: readonly string[] } | undefined,
    fitting: { what: string; places: readonly string[] } | undefined,
    sideSlots: readonly SideGunSlot[] = [],
    engineSlots: readonly EngineSocket[] = [],
    hullCells: readonly [number, number][] = [],
    near: readonly [number, number] | undefined,
    serial = 0;
  let baseProblemsCache: ReadonlySet<string> | undefined;
  const baseProblemsOf = () =>
    (baseProblemsCache ??= new Set(
      fastShipBuildProblems(original, catalog).map((p) => p.message),
    ));
  let hasPlaceDoc: ShipPrefabDocumentV1 | undefined;
  const hasPlaceCache = new Map<string, boolean>();
  let arcDoc: ShipPrefabDocumentV1 | undefined;
  const arcCache = new Map<string, SideGunArcClearance | undefined>();
  let previewCache:
    | {
        key: string;
        ship: ShipPrefabDocumentV1;
        value: {
          why?: string;
          code?: string;
          firingArc?: SideGunArcClearance;
          pieces: VesselPiece[];
        };
      }
    | undefined;
  const sideGunSpec = (what: string) => {
    const part = catalog.get(what);
    return part && isSideGun(part) ? part : undefined;
  };
  const engineSpec = (what: string) => {
    const part = catalog.get(what);
    return part &&
      part.category === "propulsion" &&
      (part.attach.includes("face") || part.attach.includes("rear"))
      ? part
      : undefined;
  };
  const openRoofSpec = (what: string) => {
    const part = catalog.get(what);
    return part &&
      part.attach.includes("top") &&
      !part.attach.includes("interior") &&
      !mountTileRequired(part.category)
      ? part
      : undefined;
  };
  const name = (what: string) =>
    what === HULL_ADD_TOOL
      ? "Add hull tile"
      : what === HULL_REMOVE_TOOL
        ? "Remove hull tile"
        : vesselPieceName(what, catalog);
  // Walls and floors do not change in the first version.
  const floors = deriveInterior(original, 0, catalog).floors.map(
    ({ cell: [x, y], extentM: [w, h] = [1, 1] }) =>
      [x, y, x + w, y + h] as const,
  );
  const run = (commands: VesselCommand[]) => {
    const edit = editVessel(ship, commands, {
      catalog,
      profile,
    });
    if (!edit.ok) return edit;
    ship = edit.document;
    swapping = undefined;
    fitting = undefined;
    const baseProblems = baseProblemsOf();
    const buildRules = fastShipBuildProblems(ship, catalog)
      .filter((p) => !baseProblems.has(p.message))
      .map((p) => ({
        code: p.code,
        text: p.message,
        ...("id" in p.ref ? { piece: p.ref.id } : {}),
      }));
    const seenTexts = new Set(edit.problems.map((p) => p.text));
    problems = [
      ...edit.problems,
      ...buildRules.filter((p) => !seenTexts.has(p.text)),
    ];
    pieces = vesselPieces(ship, catalog);
    if (!pieces.some(({ id }) => id === selected)) selected = undefined;
    return edit;
  };
  /** Empty when it worked; otherwise what is in the way. */
  const change = (label: string, forward: VesselCommand[]) => {
    const edit = run(forward);
    if (!edit.ok) return edit.problems;
    keeper?.commit(forward);
    done.push({ label, forward, back: edit.undo });
    undone = [];
    return [];
  };
  const freshId = (what: string) => {
    const base = what.replace(/[^a-z0-9]+/g, "-");
    let id: string;
    do id = `new-${base}-${++serial}`;
    while (pieces.some((p) => p.id === id));
    return id;
  };
  /** Outside, a part only takes the place of another one of its size (#985). */
  const sameSocket = (what: string, other: string) => {
    const [a, b] = [catalog.get(what), catalog.get(other)];
    return (
      !!a &&
      !!b &&
      what !== other &&
      a.category === b.category &&
      a.sizeClass === b.sizeClass &&
      a.attach.some((socket) => b.attach.includes(socket))
    );
  };
  /** Linked guns share a mount and have to be alike, so they are changed together. */
  const replacing = (id: string, what: string): VesselCommand[] => {
    const tile = ship.mounts.find((m) => m.id === id)?.tile;
    return ship.mounts
      .filter((m) => m.id === id || (tile !== undefined && m.tile === tile))
      .map((m) => ({ do: "replace", id: m.id, newId: freshId(what), what }));
  };
  const canReplace = (id: string, what: string) =>
    editVessel(ship, replacing(id, what), {
      catalog,
      profile,
    }).ok;
  const letGo = () => {
    held = undefined;
    swapping = undefined;
    fitting = undefined;
    sideSlots = [];
    engineSlots = [];
    hullCells = [];
  };
  const refreshExteriorGuides = () => {
    sideSlots =
      held && sideGunSpec(held.what)
        ? sideGunSlots(ship, held.what, {
            catalog,
            profile,
            ignoreId: held.from?.id,
          })
        : [];
    engineSlots =
      held && engineSpec(held.what)
        ? engineSockets(ship, held.what, {
            catalog,
            profile,
            ignoreId: held.from?.id,
          })
        : [];
    hullCells =
      held?.what === HULL_ADD_TOOL
        ? hullAddCandidates(ship, catalog, profile)
        : held?.what === HULL_REMOVE_TOOL
          ? hullRemoveCandidates(ship, catalog, profile)
          : [];
  };
  const replace = (old: VesselPiece, what: string) => {
    const swap = replacing(old.id, what);
    const said = change(`Swap ${nameText(old.name)}`, swap);
    const mine = swap.find((c) => c.do === "replace" && c.id === old.id);
    if (!said.length && mine?.do === "replace") selected = mine.newId;
    return said;
  };
  /** The held piece where the pointer is now, on the lines of the grid. */
  const wanted = () => {
    if (!held || !near) return undefined;
    const { id, what, turn, from } = held;
    if (isHullTool(what)) {
      const cell: [number, number] = [Math.floor(near[0]), Math.floor(near[1])];
      return { id, what, turn: "fore" as Turn, at: cell };
    }
    if (sideGunSpec(what)) {
      const snapped = snapSideGun(ship, what, near, { catalog });
      return { id, what, turn: snapped.turn, at: snapped.at };
    }
    if (engineSpec(what)) {
      const snapped = snapEngine(ship, what, near, { catalog });
      return { id, what, turn: snapped.turn, at: snapped.at };
    }
    return {
      id,
      what,
      turn,
      at: snapPiece(ship, what, near, turn, {
        catalog,
        grid: profile.grid,
        ...(from ? { from: from.at, id } : {}),
      }),
    };
  };

  return {
    original,
    catalog,
    /** The squares one can walk on. */
    floors,
    get ship() {
      return ship;
    },
    get pieces() {
      return pieces;
    },
    /** What is wrong with the design as it stands. */
    get problems() {
      return problems;
    },
    get changed() {
      return keeper ? ship !== original : done.length > 0;
    },
    get selected() {
      return pieces.find(({ id }) => id === selected);
    },
    get held() {
      return held;
    },
    get undoLabel() {
      return keeper ? keeper.undoLabel() : done.at(-1)?.label;
    },
    get redoLabel() {
      return keeper ? keeper.redoLabel() : undone.at(-1)?.label;
    },
    name,
    /** What can stand in the place of the selected piece, while somebody chooses. */
    get swapping() {
      return swapping?.fits;
    },
    startSwap(id: string, offered: readonly string[]) {
      const old = pieces.find((p) => p.id === id);
      if (!old) return;
      letGo();
      selected = id;
      swapping = {
        id,
        fits: offered.filter(
          (what) => sameSocket(what, old.what) && canReplace(id, what),
        ),
      };
    },
    swapFor(what: string) {
      const old = pieces.find((p) => p.id === swapping?.id);
      return old ? replace(old, what) : [];
    },
    /** Whether something on the hull could make room for this part (or free side/engine/roof/hull spots). */
    hasPlace(what: string) {
      if (hasPlaceDoc !== ship) {
        hasPlaceDoc = ship;
        hasPlaceCache.clear();
      }
      const cached = hasPlaceCache.get(what);
      if (cached !== undefined) return cached;
      const result =
        what === HULL_ADD_TOOL
          ? hullAddCandidates(ship, catalog, profile).length > 0
          : what === HULL_REMOVE_TOOL
            ? hullRemoveCandidates(ship, catalog, profile).length > 0
            : sideGunSpec(what)
              ? hasSideGunSlot(ship, what, { catalog, profile })
              : engineSpec(what)
                ? hasEngineSocket(ship, what, { catalog, profile })
                : openRoofSpec(what)
                  ? true
                  : pieces.some((p) => sameSocket(what, p.what));
      hasPlaceCache.set(what, result);
      return result;
    },
    /** Free port/starboard hull slots while holding a side gun (#1055). */
    get sideSlots() {
      return sideSlots;
    },
    /** Free aft/side hull sockets while holding an engine/thruster (#940). */
    get engineSlots() {
      return engineSlots;
    },
    /** Valid 1 × 1 m hull cells while holding the add/remove hull tile tool (#940). */
    get hullCells() {
      return hullCells;
    },
    /** Firing arc clearance of a placed side gun, cached per design revision (#1055). */
    arcFor(piece: VesselPiece | undefined) {
      if (!piece || piece.kind !== "side" || !sideGunSpec(piece.what))
        return undefined;
      if (arcDoc !== ship) {
        arcDoc = ship;
        arcCache.clear();
      }
      if (arcCache.has(piece.id)) return arcCache.get(piece.id);
      const mount = ship.mounts.find((m) => m.id === piece.id);
      const arc = mount ? sideGunArcClearance(ship, mount, catalog) : undefined;
      arcCache.set(piece.id, arc);
      return arc;
    },
    /** An outside part in the hand, and the pieces it can replace. */
    get fitting() {
      return (
        fitting && {
          what: fitting.what,
          places: pieces.filter(({ id }) => fitting!.places.includes(id)),
        }
      );
    },
    fitInto(id: string) {
      const old = pieces.find((p) => p.id === id);
      return old && fitting?.places.includes(id)
        ? replace(old, fitting.what)
        : [];
    },
    select(id: string | undefined) {
      letGo();
      selected = id;
    },
    /** Something new from the shelf. */
    pick(what: string) {
      const turn = held?.turn ?? "fore",
        part = catalog.get(what);
      letGo();
      selected = undefined;
      if (isHullTool(what)) {
        held = { id: what, what, turn: "fore" };
        refreshExteriorGuides();
      } else if (
        !part ||
        part.attach.includes("interior") ||
        isSideGun(part) ||
        engineSpec(what) ||
        openRoofSpec(what)
      ) {
        held = {
          id: freshId(what),
          what,
          turn:
            part && isSideGun(part) ? "port" : engineSpec(what) ? "aft" : turn,
        };
        refreshExteriorGuides();
      } else
        fitting = {
          what,
          places: pieces
            .filter((p) => sameSocket(what, p.what) && canReplace(p.id, what))
            .map(({ id }) => id),
        };
    },
    lift(id: string) {
      const from = pieces.find((p) => p.id === id);
      if (
        !from ||
        (from.kind !== "part" &&
          from.kind !== "furniture" &&
          !(
            from.kind === "side" &&
            (sideGunSpec(from.what) || engineSpec(from.what))
          ) &&
          !(from.kind === "roof" && openRoofSpec(from.what)))
      )
        return;
      letGo();
      held = { id, what: from.what, turn: from.turn ?? "fore", from };
      near = [
        (from.rect[0] + from.rect[2]) / 2,
        (from.rect[1] + from.rect[3]) / 2,
      ];
      refreshExteriorGuides();
    },
    point(at: readonly [number, number] | undefined) {
      near = at;
    },
    turnHeld(steps = 1) {
      if (held)
        held = {
          ...held,
          turn: TURNS[(TURNS.indexOf(held.turn) + steps + 4) % 4]!,
        };
    },
    /** Nothing in the hand any more; what is chosen stays chosen. */
    drop: letGo,
    /** Everything the hand carries, and why it does not fit here (memoized per snapped position). */
    preview() {
      const at = wanted();
      if (!at) return undefined;
      const key = `${at.id}|${at.what}|${at.turn}|${at.at[0]},${at.at[1]}`;
      if (previewCache?.ship === ship && previewCache.key === key)
        return previewCache.value;
      if (isHullTool(at.what)) {
        const cell: [number, number] = [at.at[0], at.at[1]];
        const problem = hullTileReason(
          ship,
          at.what === HULL_ADD_TOOL ? "add" : "remove",
          cell,
          catalog,
          profile,
        );
        const value = {
          ...{ why: problem?.text, code: problem?.code },
          firingArc: undefined as SideGunArcClearance | undefined,
          pieces: [
            {
              id: at.what,
              kind: "side" as const,
              what: at.what,
              name: name(at.what),
              at: cell,
              rect: [cell[0], cell[1], cell[0] + 1, cell[1] + 1] as [
                number,
                number,
                number,
                number,
              ],
            },
          ],
        };
        previewCache = { key, ship, value };
        return value;
      }
      const boxes = carriedPieces(ship, at, { catalog });
      const problem = canPlace(ship, at, { catalog, profile })[0];
      const isSide = !!sideGunSpec(at.what);
      const previewMount = isSide
        ? {
            id: at.id,
            component: at.what,
            attach: "face" as const,
            at: at.at,
            normal: at.turn,
          }
        : undefined;
      const value = {
        ...{ why: problem?.text, code: problem?.code },
        ...(previewMount
          ? { firingArc: sideGunArcClearance(ship, previewMount, catalog) }
          : {}),
        pieces: vesselPieces(
          {
            ...ship,
            mounts: boxes
              .filter(({ what }) => catalog.get(what))
              .map((b) => ({
                id: b.id,
                component: b.what,
                attach:
                  sideGunSpec(b.what) || engineSpec(b.what)
                    ? ("face" as const)
                    : openRoofSpec(b.what)
                      ? ("top" as const)
                      : ("interior" as const),
                at: b.at,
                normal: b.turn,
              })),
            fixtures: boxes
              .filter(({ what }) => !catalog.get(what))
              .map((b) => ({
                id: b.id,
                design: b.what as PrefabFixtureDesign,
                at: b.at,
                facing: b.turn ?? "fore",
              })),
          } as ShipPrefabDocumentV1,
          catalog,
        ),
      };
      previewCache = { key, ship, value };
      return value;
    },
    /** Puts the held piece down where the pointer is. */
    place() {
      const at = wanted();
      if (!at || !held) return [];
      if (isHullTool(at.what)) {
        const cell: [number, number] = [at.at[0], at.at[1]];
        const cmd: VesselCommand =
          at.what === HULL_ADD_TOOL
            ? { do: "hull-add", cell }
            : { do: "hull-remove", cell };
        const said = change(
          at.what === HULL_ADD_TOOL ? "Add hull tile" : "Remove hull tile",
          [cmd],
        );
        if (!said.length) refreshExteriorGuides();
        return said;
      }
      const { from } = held;
      const { id, what, turn } = at;
      const said = change(`${from ? "Move" : "Add"} ${nameText(name(what))}`, [
        from
          ? { do: "move", id, at: at.at, turn }
          : { do: "place", id, what, at: at.at, turn },
      ]);
      if (said.length) return said;
      if (from) {
        selected = id;
        held = undefined;
        sideSlots = [];
        engineSlots = [];
        hullCells = [];
      } // One more of the same, as from a box of them.
      else {
        held = { ...held, id: freshId(what) };
        refreshExteriorGuides();
      }
      return [];
    },
    takeOut(id: string) {
      const piece = pieces.find((p) => p.id === id);
      return piece
        ? change(`Take out ${nameText(piece.name)}`, [{ do: "remove", id }])
        : [];
    },
    /** The design as its keeper has it now; what is in the hand stays there. */
    take(document: ShipPrefabDocumentV1, wrong: readonly VesselProblem[]) {
      ship = document;
      problems = wrong;
      pieces = vesselPieces(ship, catalog);
      if (!pieces.some(({ id }) => id === selected)) selected = undefined;
      const gone = (id?: string) => id && !pieces.some((p) => p.id === id);
      if (gone(held?.from?.id) || gone(swapping?.id)) letGo();
    },
    undo() {
      if (keeper) return keeper.undo();
      const step = done.pop();
      if (!step) return;
      held = undefined;
      run(step.back);
      undone.push(step);
    },
    redo() {
      if (keeper) return keeper.redo();
      const step = undone.pop();
      if (!step) return;
      held = undefined;
      run(step.forward);
      done.push(step);
    },
  };
}
export type ShipDesign = ReturnType<typeof createShipDesign>;

const floorFitCache = new WeakMap<ShipPrefabDocumentV1, Map<string, boolean>>();

/** Whether a machine of this size can stand in any room, with everything else out of the way. */
export function hasFloorFor(
  design: ShipDesign,
  [w, d]: readonly [number, number],
) {
  const [a, b] = [Math.ceil(w), Math.ceil(d)];
  const key = a <= b ? `${a}x${b}` : `${b}x${a}`;
  let byDoc = floorFitCache.get(design.ship);
  if (!byDoc) {
    byDoc = new Map();
    floorFitCache.set(design.ship, byDoc);
  }
  const hit = byDoc.get(key);
  if (hit !== undefined) return hit;
  const { rooms } = design.ship;
  const fits = rooms.some(({ rect: [x0, y0, x1, y1] }) => {
    const inside = new Set(
      design.floors
        .filter((f) => f[0] >= x0 && f[1] >= y0 && f[2] <= x1 && f[3] <= y1)
        .filter((f) => f[2] - f[0] === 1 && f[3] - f[1] === 1)
        .map((f) => `${f[0]},${f[1]}`),
    );
    const clear = (x: number, y: number, cw: number, ch: number) => {
      for (let i = 0; i < cw; i++)
        for (let j = 0; j < ch; j++)
          if (!inside.has(`${x + i},${y + j}`)) return false;
      return true;
    };
    return [...inside].some((cellKey) => {
      const [x, y] = cellKey.split(",").map(Number) as [number, number];
      return clear(x, y, a, b) || clear(x, y, b, a);
    });
  });
  byDoc.set(key, fits);
  return fits;
}

/** Metres from the deck to the top of a piece, for the box around it. */
export function pieceHeight(what: string, catalog: PrefabComponentCatalog) {
  if (isHullTool(what)) return 2.31;
  const part = catalog.get(what);
  return (
    (part?.heightTexels ??
      cabinPiece(what)?.texels[2] ??
      fixtureDesignTexels(what as PrefabFixtureDesign)[2]) / 16
  );
}
