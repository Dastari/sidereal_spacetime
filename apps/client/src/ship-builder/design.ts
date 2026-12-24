import {
  deriveInterior,
  fixtureDesignTexels,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { cabinPiece } from "@sidereal/content/cabin-furniture";
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  canPlace,
  carriedPieces,
  editVessel,
  PLAYER_PROFILE,
  snapPiece,
  vesselPieceName,
  vesselPieces,
  type Turn,
  type VesselCommand,
  type VesselPiece,
  type VesselProblem,
} from "@sidereal/sim/vessel-edit";

const TURNS: readonly Turn[] = ["fore", "port", "aft", "starboard"];
interface Step {
  readonly label: string;
  readonly forward: VesselCommand[];
  readonly back: VesselCommand[];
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
) {
  let ship = original,
    pieces = vesselPieces(ship, catalog),
    problems: readonly VesselProblem[] = [],
    done: Step[] = [],
    undone: Step[] = [],
    selected: string | undefined,
    held: HeldPiece | undefined,
    swapping: { id: string; fits: readonly string[] } | undefined,
    near: readonly [number, number] | undefined,
    serial = 0;
  const name = (what: string) => vesselPieceName(what, catalog);
  // Walls and floors do not change in the first version.
  const floors = deriveInterior(original, 0, catalog).floors.map(
    ({ cell: [x, y], extentM: [w, h] = [1, 1] }) =>
      [x, y, x + w, y + h] as const,
  );
  const run = (commands: VesselCommand[]) => {
    const edit = editVessel(ship, commands, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!edit.ok) return edit;
    ship = edit.document;
    swapping = undefined;
    problems = edit.problems;
    pieces = vesselPieces(ship, catalog);
    if (!pieces.some(({ id }) => id === selected)) selected = undefined;
    return edit;
  };
  /** Empty when it worked; otherwise what is in the way. */
  const change = (label: string, forward: VesselCommand[]) => {
    const edit = run(forward);
    if (!edit.ok) return edit.problems;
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
  /** The held piece where the pointer is now, on the lines of the grid. */
  const wanted = () => {
    if (!held || !near) return undefined;
    const { id, what, turn, from } = held;
    return {
      id,
      what,
      turn,
      at: snapPiece(ship, what, near, turn, {
        catalog,
        grid: PLAYER_PROFILE.grid,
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
      return done.length > 0;
    },
    get selected() {
      return pieces.find(({ id }) => id === selected);
    },
    get held() {
      return held;
    },
    get undoLabel() {
      return done.at(-1)?.label;
    },
    get redoLabel() {
      return undone.at(-1)?.label;
    },
    name,
    /** What can stand in the place of the selected piece, while somebody chooses. */
    get swapping() {
      return swapping?.fits;
    },
    startSwap(id: string, offered: readonly string[]) {
      const old = pieces.find((p) => p.id === id),
        spec = old && catalog.get(old.what);
      if (!old || !spec) return;
      held = undefined;
      selected = id;
      swapping = {
        id,
        fits: offered.filter((what) => {
          const other = catalog.get(what);
          return (
            what !== old.what &&
            other?.category === spec.category &&
            other.attach.some((a) => spec.attach.includes(a)) &&
            editVessel(
              ship,
              [{ do: "replace", id, newId: freshId(what), what }],
              { catalog, profile: PLAYER_PROFILE },
            ).ok
          );
        }),
      };
    },
    stopSwap() {
      swapping = undefined;
    },
    swapFor(what: string) {
      const old = pieces.find((p) => p.id === swapping?.id);
      if (!old) return [];
      const newId = freshId(what);
      const said = change(`Swap ${nameText(old.name)}`, [
        { do: "replace", id: old.id, newId, what },
      ]);
      if (!said.length) selected = newId;
      return said;
    },
    select(id: string | undefined) {
      held = undefined;
      swapping = undefined;
      selected = id;
    },
    /** Something new from the shelf. */
    pick(what: string) {
      swapping = undefined;
      selected = undefined;
      held = { id: freshId(what), what, turn: held?.turn ?? "fore" };
    },
    lift(id: string) {
      const from = pieces.find((p) => p.id === id);
      if (!from || (from.kind !== "part" && from.kind !== "furniture")) return;
      swapping = undefined;
      held = { id, what: from.what, turn: from.turn ?? "fore", from };
      near = [
        (from.rect[0] + from.rect[2]) / 2,
        (from.rect[1] + from.rect[3]) / 2,
      ];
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
    drop() {
      held = undefined;
    },
    /** Everything the hand carries, and why it does not fit here. */
    preview() {
      const at = wanted();
      if (!at) return undefined;
      const boxes = carriedPieces(ship, at, { catalog });
      return {
        why: canPlace(ship, at, { catalog })[0]?.text,
        pieces: vesselPieces(
          {
            ...ship,
            mounts: boxes
              .filter(({ what }) => catalog.get(what))
              .map((b) => ({
                id: b.id,
                component: b.what,
                attach: "interior" as const,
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
    },
    /** Puts the held piece down where the pointer is. */
    place() {
      const at = wanted();
      if (!at || !held) return [];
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
      } // One more of the same, as from a box of them.
      else held = { ...held, id: freshId(what) };
      return [];
    },
    takeOut(id: string) {
      const piece = pieces.find((p) => p.id === id);
      return piece
        ? change(`Take out ${nameText(piece.name)}`, [{ do: "remove", id }])
        : [];
    },
    undo() {
      const step = done.pop();
      if (!step) return;
      held = undefined;
      run(step.back);
      undone.push(step);
    },
    redo() {
      const step = undone.pop();
      if (!step) return;
      held = undefined;
      run(step.forward);
      done.push(step);
    },
  };
}
export type ShipDesign = ReturnType<typeof createShipDesign>;

/** Metres from the deck to the top of a piece, for the box around it. */
export function pieceHeight(what: string, catalog: PrefabComponentCatalog) {
  const part = catalog.get(what);
  return (
    (part?.heightTexels ??
      cabinPiece(what)?.texels[2] ??
      fixtureDesignTexels(what as PrefabFixtureDesign)[2]) / 16
  );
}
