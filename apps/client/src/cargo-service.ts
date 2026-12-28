import { gradeMark } from "@sidereal/content/material-stock";
import { holdLift } from "@sidereal/sim/crane";
import { placedName } from "./container-selection";
import { constructionInstances } from "@sidereal/net/visited-ship";
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import {
  deckCargoEditor,
  type DeckCargoDrag,
  type DeckCargoFrame,
  type DeckCargoHost,
} from "./deck-cargo";
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import { actionText, nameText } from "@sidereal/canvas-ui/kit";
import {
  bindsWhenWorn,
  itemDefinitionOf,
} from "@sidereal/content/item-presentation";
import { freightPaintWeights } from "@sidereal/content/freight-paint";
import type { DbConnection } from "@sidereal/net";
import {
  type CargoContainerSpec,
  type CargoValidationErrorCode,
  CARGO_CONTAINER_SIZE_CLASSES,
  cargoContainerSpec,
  cargoFootprintForRotation,
  crateNames,
  effectiveDeckClearHeightM,
  isPlayerCargoSizeClass,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import { isSuitLockerKind } from "@sidereal/sim/inventory-slot-policy";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import {
  cargoLayout,
  cargoTransferPreview,
  suggestCargoCell,
} from "./cargo-service-layout";
import { activeCharacter } from "./character-roster";
import {
  CARGO_GRANT_DURATIONS,
  MAX_GRANTS_PER_SHIP,
  formatGrantCountdown,
  grantShipCargoAccess,
  readShipCargoGrants,
  revokeShipCargoAccess,
} from "./cargo-grants-service";
import { createOperationId } from "./operation-id";

// SpacetimeDB generates baseZm from base_zm. The shared simulation and
// rendering contract uses baseZM (Z coordinate in metres).
export function shipCargoRows(
  connection: DbConnection,
  shipId: string,
  deckId?: string,
) {
  const all = [...connection.db.ownShipCargoContainers.iter()];
  const names = crateNames(all);
  return all
    .filter(
      (row) =>
        row.shipId === shipId &&
        (deckId === undefined || row.deckId === deckId),
    )
    .map((row) => ({
      ...row,
      label: names.get(row.id)!,
      baseZM: row.baseZm,
    }));
}

function freightImage(spec: CargoContainerSpec, key: string) {
  if (spec.mountKind !== "floor" || !isPlayerCargoSizeClass(spec.sizeClass))
    return {};
  const asset = "/assets/ship-objects/freight-r001/" + spec.sizeClass;
  return {
    thumbnail: asset + ".png",
    thumbnailPaint: key
      ? { mask: asset + ".mask.png", key, weights: freightPaintWeights }
      : undefined,
  };
}

type Page =
  | "home"
  | "sizes"
  | "placement"
  | "items"
  | "destination"
  | "transfer"
  | "locker"
  | "beacon"
  | "access";
type Command = {
  stamp: string;
  run: (id: string) => Promise<unknown>;
  success: string;
};
/** Short enough to read beside a crate that is being dragged. */
const placementReasons: Partial<Record<CargoValidationErrorCode, string>> = {
  overlap: "Another container is there.",
  out_of_bounds: "Outside the deck.",
  unsupported_stack: "It would hang over the crate below.",
  supporting_cargo: "Another crate stands on this one.",
  unsupported_floor: "There is no floor under all of it.",
  wall_collision: "A wall or a door is in the way.",
  crew_blocked: "Somebody stands there.",
  no_access_approach: "Nobody could reach it there.",
};
const integer = (input: string) =>
  /^-?\d+$/.test(input) ? Number(input) : NaN;
// Keep item-grid coordinates and quantities integral. Only deck metres snap in halves.
const deckCoordinate = (input: string) =>
  /^-?(?:\d+(?:\.[05])?|\.5)$/.test(input) ? Number(input) : NaN;
const reach = SCOPED_INVENTORY_LIMITS.reachM;
export type CargoServiceHost = DeckCargoHost & {
  openStorage?(id: string): boolean;
  /** Goes on to building production lines (#699). */
  buildLine?(): void;
  /** Open straight into a held world-view drag of this placed container. */
  drag?: DeckCargoDrag & { containerId: string };
  /** Reports why a direct drag could not start or was rejected. */
  reject?(text: string): void;
};

/** The ship manifest authorizes metadata only. Transfer endpoints come from
 * the carried and reachable projections; never infer an empty hold from silence. */
export function openCargoService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  host?: CargoServiceHost,
) {
  const { db, reducers } = connection;
  let page: Page = "home",
    scope = "",
    generation = 0;
  let pending = false,
    disposed = false,
    error = "",
    notice = "";
  let draft = {
    containerId: "",
    sizeClass: "",
    deckId: "",
    x: "",
    y: "",
    turns: 0,
    label: "",
  };
  let sourceId = "",
    itemId = "",
    destinationId = "",
    quantity = "1",
    manual = false,
    rotated = false,
    column = "1",
    row = "1",
    grantDurationSec = 900;
  const knownGrantNames = new Map<string, string>();
  let layout: ReturnType<typeof cargoLayout> | undefined,
    cachedDocument: string | undefined,
    cachedFurnishings: string | undefined;
  let retry: { stamp: string; operationId: string } | undefined;
  let editor: ReturnType<typeof deckCargoEditor>;
  // A direct drag owns the whole panel: it never shows the form and closes
  // the service when it commits, snaps back or is rejected.
  let direct = false;
  const form = createServiceWindow(() => read(), close);
  const display: CanvasServiceView & { close(): boolean } = {
    draw: (ui) => (editor?.display ?? form).draw(ui),
    scroll: (delta, x, y) => (editor?.display ?? form).scroll(delta, x, y),
    close: () => editor?.display.close?.() ?? form.close(),
  };
  function endPreview() {
    editor?.dispose();
    editor = undefined;
  }
  function startPreview(frame: DeckCargoFrame, drag?: DeckCargoDrag) {
    if (!host || editor || disposed || pending) return;
    const original = { ...draft };
    editor = deckCargoEditor(
      host,
      frame,
      {
        read: () => read().preview,
        pending: () => pending,
        invalidate,
        move(x, y, turn) {
          draft.x = String(x);
          draft.y = String(y);
          draft.turns = turn;
          error = "";
          invalidate();
        },
        submit: (stamp) => void send(stamp),
        cancel() {
          endPreview();
          draft = original;
          if (direct) close();
          else navigate("placement");
        },
      },
      drag,
    );
    if (!editor) error = "Wait for the deck to finish loading and try again.";
    generation++;
    invalidate();
  }
  function navigate(next: Page) {
    page = next;
    generation++;
    error = notice = "";
    display.scroll(-Infinity);
    invalidate();
  }

  async function send(stamp: string) {
    if (disposed || pending) return;
    const current = read().command;
    if (!current || current.stamp !== stamp) {
      error = "The storage changed meanwhile. Look again, then confirm.";
      display.scroll(-Infinity);
      invalidate();
      return;
    }
    const operationId =
      retry?.stamp === stamp ? retry.operationId : createOperationId();
    pending = true;
    generation++;
    error = notice = "";
    invalidate();
    try {
      await current.run(operationId);
      if (disposed) return;
      retry = undefined;
      endPreview();
      page = "home";
      notice = current.success;
      if (direct) close();
    } catch (e) {
      if (disposed) return;
      retry = { stamp, operationId };
      error = e instanceof Error ? e.message : String(e);
      if (direct) {
        // The server keeps the container where it was. Snap the preview back.
        endPreview();
        host?.reject?.(error);
        close();
      }
    } finally {
      pending = false;
      if (!disposed) {
        display.scroll(-Infinity);
        invalidate();
      }
    }
  }
  function read() {
    const rows: ServiceRow[] = [];
    const view = {
      title: "Cargo manager",
      rows,
      pending,
      command: undefined as Command | undefined,
      preview: undefined as DeckCargoFrame | undefined,
      roots: undefined as Set<string> | undefined,
    };
    const epoch = generation;
    const active = () => !disposed && !pending && generation === epoch;
    const text = (
      text: string,
      tone: "normal" | "muted" | "warning" | "error" = "muted",
    ) => rows.push({ kind: "text", text, tone });
    const button = (
      id: string,
      text: string,
      run: () => void,
      disabled = false,
      primary = false,
    ) =>
      rows.push({
        kind: "button",
        id: "cargo-" + id,
        text,
        primary,
        disabled: pending || disabled,
        run: () => {
          if (active() && !disabled) run();
        },
      });
    function input(
      id: string,
      label: string,
      value: string,
      change: (v: string) => void,
      maxQuantity?: number,
    ) {
      rows.push({
        kind: "input",
        id: "cargo-" + id,
        label,
        value,
        max: id === "label" ? 48 : 10,
        maxQuantity,
        change(v) {
          if (!active()) return;
          change(v);
          error = "";
          invalidate();
        },
      });
    }
    function commit(
      label: string,
      args: object,
      success: string,
      run: Command["run"],
      disabled = false,
      supportHeight?: number,
    ) {
      const stamp = JSON.stringify(
        [scope, page, args, supportHeight],
        (_, v) => (typeof v === "bigint" ? String(v) : v),
      );
      if (!disabled) view.command = { stamp, success, run };
      button(
        "submit",
        pending
          ? "Waiting for confirmation…"
          : retry?.stamp === stamp
            ? "Retry " + label.toLowerCase()
            : label,
        () => void send(stamp),
        disabled,
        true,
      );
    }
    const actor =
      connection.isActive && !disposed ? activeCharacter(db) : undefined;
    const visit = actor?.connected
      ? [...db.ownConstructionLocation.iter()].find(
          (v) => v.characterId === actor.id && v.instanceId === actor.shipId,
        )
      : undefined;
    if (!visit || !actor) {
      text("Board a ship to manage cargo.", "warning");
      return view;
    }
    const identity = JSON.stringify([
      actor.id,
      actor.shipId,
      visit.visitId,
      visit.deckId,
    ]);
    if (scope && identity !== scope) {
      text(
        "You are on another deck now. Open the cargo manager again.",
        "warning",
      );
      return view;
    }
    scope = identity;
    const ship = [...db.ownShips.iter()].find((s) => s.id === actor.shipId);
    const decks = [...db.ownConstructionDecks.iter()].filter(
      (d) => d.instanceId === actor.shipId,
    );
    const deck = decks.find((d) => d.id === visit.deckId);
    const holds = shipCargoRows(connection, actor.shipId);
    const reachable = [...db.ownReachableCargoContainers.iter()]
      .filter((c) => c.kind === "grid")
      .map((c) => ({ ...c, name: placedName(c) }));
    const visible = new Set(reachable.map((c) => c.id));
    const here = holds.filter((c) => c.deckId === visit.deckId);
    const accessHelp =
      "To move goods, stand within " +
      reach +
      " m of a storage, with nothing in between. On the ship of somebody else its owner must let you use the cargo.";
    if (page !== "home")
      button("back", "Back to the cargo manager", () => navigate("home"));
    if (error) text(error, "error");
    if (notice) text(notice, "normal");

    const currentLayout = () => {
      const instance = constructionInstances(db).find(
        (i) => i.id === actor.shipId,
      );
      if (
        !layout ||
        instance?.documentJson !== cachedDocument ||
        instance?.furnishingsJson !== cachedFurnishings
      ) {
        cachedDocument = instance?.documentJson;
        cachedFurnishings = instance?.furnishingsJson;
        layout = cargoLayout(cachedDocument, cachedFurnishings);
      }
      return layout;
    };
    const roomOf = (hold: { deckId: string; x: number; y: number }) =>
      currentLayout().roomAt(
        decks.find((d) => d.id === hold.deckId),
        hold,
      );
    const lockers = new Map(
      [...db.ownReachableCargoSlotPolicies.iter()].flatMap((row) => {
        if (!isSuitLockerKind(row.fixtureKind)) return [];
        const root = reachable.find(
          (c) => c.id === row.containerId && !c.parentItemId,
        );
        if (!root) return [];
        const style = {
          "suit-locker-glass": "Glass locker",
          "suit-locker-open": "Open rack",
          "suit-mannequin": "Mannequin",
        }[row.fixtureKind];
        return [
          [root.id, { style, root, policyRevision: row.revision }] as const,
        ];
      }),
    );
    if (page === "locker") {
      view.title = "Exchange outfit";
      const locker = lockers.get(sourceId);
      const inventory = [...db.ownInventoryState.iter()][0];
      if (!locker || !inventory) {
        text("You cannot reach this locker. Move closer.", "warning");
        return view;
      }
      const incoming = [...db.ownReachableCargoItems.iter()].filter(
        (item) => item.containerId === sourceId,
      );
      const outgoing = [...db.ownInventoryItems.iter()].filter(
        (item) => item.equipmentSlot && item.equipmentSlot !== "hand",
      );
      text(locker.style + "  ·  " + locker.root.name, "normal");
      text(
        "Swap the entire outfit, including the backpack and its contents. Empty slots remove worn pieces.",
        "warning",
      );
      const args = {
        sourceContainerId: sourceId,
        expectedSourceRevision: locker.root.revision,
        expectedCharacterRevision: inventory.revision,
      };
      commit(
        incoming.length
          ? outgoing.length
            ? "Swap outfits"
            : "Wear stored outfit"
          : "Store worn outfit",
        { ...args, policyRevision: locker.policyRevision },
        "Outfit exchanged.",
        (operationId) => reducers.exchangeSuitLocker({ ...args, operationId }),
        !incoming.length && !outgoing.length,
      );
      for (const [title, list] of [
        ["Put on", incoming],
        ["Leave here", outgoing],
      ] as const) {
        text(title + "  ·  " + list.length, "normal");
        for (const i of list)
          text(
            nameText(itemDefinitionOf(i)?.name ?? i.definitionId) +
              (list === incoming && bindsWhenWorn(i)
                ? "  ·  binds to you for good"
                : ""),
          );
      }
      return view;
    }
    if (page === "access") {
      view.title = "Cargo access";
      const grants = readShipCargoGrants(
        db,
        actor.shipId,
        actor.id,
        knownGrantNames,
      );
      if (grants.received.length) {
        text("You may use", "normal");
        for (const g of grants.received)
          text(
            `${nameText(g.shipName)}  ·  ${formatGrantCountdown(g.remainingSec, g.expiresAtMs)}`,
          );
      }
      if (!grants.ownedShip) {
        if (!grants.received.length)
          text("Board a ship you own to share its cargo.", "warning");
        return view;
      }
      text(
        `${nameText(grants.ownedShip.name)}  ·  ${grants.issued.length} / ${MAX_GRANTS_PER_SHIP} active`,
        "normal",
      );
      text("A new permission lasts:");
      for (const option of CARGO_GRANT_DURATIONS)
        button(
          "grant-duration-" + option.seconds,
          option.label,
          () => {
            grantDurationSec = option.seconds;
            error = "";
            invalidate();
          },
          false,
          grantDurationSec === option.seconds,
        );
      text(
        "Whoever is also your passenger becomes crew: they read and switch the machines of this ship.",
      );
      text("Allowed now", "normal");
      if (!grants.issued.length) {
        text("Only you can use this ship's cargo.");
      } else {
        for (const g of grants.issued) {
          text(
            `${nameText(g.granteeName)}  ·  ${formatGrantCountdown(g.remainingSec, g.expiresAtMs)}`,
          );
          const activeGrant = db.ownShipInventoryGrants.id.find(g.id);
          if (activeGrant) {
            const sharing = !!db.ownScannerShares.grantId.find(g.id);
            button(
              "share-scanner-" + g.granteeId,
              actionText(
                sharing
                  ? "Stop sharing sensors with"
                  : "Share sensors and location with",
                g.granteeName,
              ),
              () => {
                pending = true;
                error = "";
                invalidate();
                void reducers
                  .setScannerShare({
                    grantId: g.id,
                    revision: activeGrant.revision,
                    allow: !sharing,
                  })
                  .catch((e: unknown) => {
                    error = e instanceof Error ? e.message : String(e);
                  })
                  .finally(() => {
                    pending = false;
                    if (!disposed) invalidate();
                  });
              },
            );
          }
          button(
            "grant-revoke-" + g.granteeId,
            actionText("Take back from", g.granteeName),
            () => {
              pending = true;
              error = "";
              notice = "";
              invalidate();
              void revokeShipCargoAccess(connection, {
                shipId: g.shipId,
                granteeId: g.granteeId,
              })
                .then(() => {
                  if (disposed) return;
                  notice = `${nameText(g.granteeName)} can no longer use the cargo.`;
                })
                .catch((e) => {
                  if (disposed) return;
                  error = e instanceof Error ? e.message : String(e);
                })
                .finally(() => {
                  pending = false;
                  if (!disposed) invalidate();
                });
            },
          );
        }
      }
      text("Allow another player", "normal");
      if (!grants.candidates.length) {
        text("Nobody else is aboard or docked nearby.");
      } else {
        const full = grants.issued.length >= MAX_GRANTS_PER_SHIP;
        const mins = Math.round(grantDurationSec / 60);
        for (const person of grants.candidates) {
          button(
            "grant-allow-" + person.characterId,
            `${person.hasActiveGrant ? actionText("Renew", person.name) : actionText("Allow", person.name)} (${mins} min)  ·  ${person.locationLabel}`,
            () => {
              pending = true;
              error = "";
              notice = "";
              invalidate();
              void grantShipCargoAccess(connection, {
                shipId: grants.ownedShip!.id,
                granteeId: person.characterId,
                durationSeconds: grantDurationSec,
              })
                .then(() => {
                  if (disposed) return;
                  notice = `${nameText(person.name)} may use the cargo for ${mins} min.`;
                })
                .catch((e) => {
                  if (disposed) return;
                  error = e instanceof Error ? e.message : String(e);
                })
                .finally(() => {
                  pending = false;
                  if (!disposed) invalidate();
                });
            },
            full && !person.hasActiveGrant,
            !person.hasActiveGrant,
          );
        }
      }
      return view;
    }
    if (page === "beacon") {
      view.title = "Scanner beacon";
      text(
        "From the helm, leave a survey scanner and a power cell at the ship’s position. Watch its sector on the map.",
      );
      text(
        "Only you receive its signal, even if you lose your ship. A cell lasts one hour. Anyone can take either item. The crate expires with its contents.",
        "warning",
      );
      const items = [...db.ownInventoryItems.iter()];
      const part = (id: string) =>
        items.find(
          (i) => i.definitionId === id && !i.equipmentSlot && i.quantity === 1,
        );
      const scanner = part("scanner"),
        cell = part("power-cell"),
        inventory = [...db.ownInventoryState.iter()][0];
      if (!scanner || !cell || !inventory)
        text("Carry one loose survey scanner and one power cell.", "warning");
      else {
        const args = {
          scannerId: scanner.id,
          cellId: cell.id,
          expectedRevision: inventory.revision,
        };
        commit(
          "Release both items into space",
          args,
          "Scanner beacon deployed.",
          (operationId) => reducers.deployScanner({ ...args, operationId }),
        );
      }
      return view;
    }
    if (page === "home") {
      if (ship)
        button("beacon", "Deploy scanner beacon…", () => navigate("beacon"));
      const grants = readShipCargoGrants(
        db,
        actor.shipId,
        actor.id,
        knownGrantNames,
      );
      const hereGrant = grants.received.find((g) => g.shipId === actor.shipId);
      if (hereGrant)
        text(
          `You may use the cargo here  ·  ${formatGrantCountdown(hereGrant.remainingSec, hereGrant.expiresAtMs)}`,
          "normal",
        );
      for (const [id, { style, root }] of lockers) {
        button(
          "locker-" + id,
          style + "  ·  " + root.name,
          () => {
            sourceId = id;
            navigate("locker");
          },
          false,
          true,
        );
      }
      text(
        nameText(ship?.name ?? "This ship") +
          "  ·  " +
          (deck?.name ?? "Current deck"),
        "normal",
      );
      text(
        `Containers on this deck: ${here.length}. On the whole ship: ${holds.length}.`,
      );
      button(
        "place",
        "Place a container",
        () => navigate("sizes"),
        !ship || !deck,
        true,
      );
      button(
        "items",
        "Transfer items",
        () => navigate("items"),
        !reachable.length,
      );
      if (ship || grants.received.length)
        button(
          "access",
          grants.issued.length
            ? `Cargo access  ·  ${grants.issued.length}`
            : "Cargo access",
          () => navigate("access"),
        );
      if (host?.buildLine)
        button("build-line", "Build a production line", host.buildLine);
      if (host?.openStorage) {
        const placements = new Map(here.map((h) => [h.id, h]));
        const paintKey = placements.size ? currentLayout().paintKey : "";
        for (const root of reachable) {
          if (root.parentItemId) continue;
          const open = () => {
            if (!active()) return;
            // Access can expire between painting the list and activating a row.
            if (read().roots?.has(root.id) && host.openStorage?.(root.id)) {
              close();
              return;
            }
            error = "You cannot reach this storage. Move closer.";
            invalidate();
          };
          const hold = placements.get(root.id);
          const spec = hold && cargoContainerSpec(hold.sizeClass);
          if (hold?.sizeClass === "ship-part-box") continue;
          const name = hold?.label || root.name || "Ship storage";
          if (!hold || !spec || spec.mountKind !== "floor") {
            button("open-" + root.id, actionText("Open", name), open);
            continue;
          }
          rows.push({
            kind: "choice",
            id: "cargo-open-" + root.id,
            text: nameText(name),
            badge: hold.baseZM ? "+" + hold.baseZM + " m" : "Floor",
            detail: ["Open", roomOf(hold), spec.slotCount + " slots"]
              .filter(Boolean)
              .join("  ·  "),
            ...freightImage(spec, paintKey),
            run: open,
            disabled: pending,
          });
        }
        view.roots = new Set(
          reachable.filter((c) => !c.parentItemId).map((c) => c.id),
        );
      }
      if (!ship) text("Ask the ship owner to place new containers.", "warning");
      if (
        !reachable.length ||
        here.some((c) => c.sizeClass !== "ship-part-box" && !visible.has(c.id))
      )
        text(accessHelp, "warning");
      if (holds.length) text("Choose a container to move or turn it.");
      for (const hold of holds) {
        if (hold.lift) {
          text(
            nameText(hold.label) +
              (hold.lift.pausedMicros
                ? " · Crane waiting for power or a clear path"
                : " · Bridge crane moving"),
            "normal",
          );
          continue;
        }
        const deckName =
          decks.find((d) => d.id === hold.deckId)?.name ?? "Other deck";
        button(
          "move-" + hold.id,
          [
            nameText(hold.label) + (hold.baseZM ? `  ↑ ${hold.baseZM} m` : ""),
            roomOf(hold),
            hold.sizeClass === "ship-part-box"
              ? hold.maxMassKg + " kg"
              : visible.has(hold.id)
                ? "In reach"
                : hold.deckId === visit.deckId
                  ? // The owner may use every container aboard.
                    ship
                    ? "Out of reach"
                    : "No access"
                  : deckName,
          ]
            .filter(Boolean)
            .join("  ·  "),
          () => {
            draft = {
              containerId: hold.id,
              deckId: hold.deckId,
              sizeClass: hold.sizeClass,
              x: String(hold.x),
              y: String(hold.y),
              turns: hold.quarterTurns,
              label: hold.label,
            };
            navigate("placement");
          },
        );
      }
      return view;
    }
    if (page === "sizes" || page === "placement") {
      const plan = currentLayout();
      if (!deck) {
        text("The deck is still loading.", "warning");
        return view;
      }
      const at = plan.actorCell(actor.localX, actor.localY);
      if (page === "sizes") {
        view.title = "Choose storage";
        text(
          "Containers stand on the floor or on level containers below them.",
        );
        for (const size of CARGO_CONTAINER_SIZE_CLASSES) {
          const spec = cargoContainerSpec(size)!;
          rows.push({
            kind: "choice",
            id: "cargo-" + size,
            text: nameText(spec.displayName),
            badge:
              spec.mountKind === "wall"
                ? "Wall"
                : spec.footprintCellsX * spec.footprintCellsY === 1
                  ? "1 tile"
                  : `${spec.footprintCellsX * spec.footprintCellsY} tiles`,
            detail: `${spec.footprintCellsX} × ${spec.footprintCellsY} × ${spec.heightM} m  ·  ${spec.slotCount} slots  ·  ${spec.maxMassKg} kg`,
            ...freightImage(spec, plan.paintKey),
            disabled: pending || !ship,
            run: () => {
              if (!active() || !ship) return;
              const cell =
                suggestCargoCell(
                  at,
                  deck.id,
                  size,
                  0,
                  plan.bounds(deck),
                  holds,
                  undefined,
                  plan.clearance(
                    deck,
                    actor.localX,
                    actor.localY,
                    spec.footprintCellsX,
                    spec.footprintCellsY,
                  ),
                  effectiveDeckClearHeightM(deck.ceiling, plan.isPrefab),
                ) ?? at;
              draft = {
                containerId: "",
                sizeClass: size,
                deckId: deck.id,
                x: String(cell.x),
                y: String(cell.y),
                turns: 0,
                label: "",
              };
              navigate("placement");
            },
          });
        }
        return view;
      }
      const held = holds.find((h) => h.id === draft.containerId);
      const spec = cargoContainerSpec(draft.sizeClass);
      const target = decks.find((d) => d.id === draft.deckId);
      if (!spec || !target || (draft.containerId ? !held : !ship)) {
        text("This container is gone.", "warning");
        return view;
      }
      view.title = held ? "Move container" : "Place container";
      const bounds = plan.bounds(target);
      const footprint = cargoFootprintForRotation(spec, draft.turns)!;
      const coords = {
        deckId: target.id,
        x: deckCoordinate(draft.x),
        y: deckCoordinate(draft.y),
        quarterTurns: draft.turns,
      };
      const result = validateCargoGridPlacement({
        ...coords,
        sizeClass: spec.sizeClass,
        containerId: held?.id,
        bounds,
        existing: holds,
        deckClearHeightM: effectiveDeckClearHeightM(
          target.ceiling,
          plan.isPrefab,
        ),
      });
      text(
        nameText(held?.label || spec.displayName) +
          "  ·  " +
          footprint.width +
          " × " +
          footprint.height +
          " × " +
          spec.heightM +
          " m",
        "normal",
      );
      text(
        held?.sizeClass === "ship-part-box"
          ? held.maxMassKg + " kg  ·  " + target.name
          : spec.gridWidth +
              " × " +
              spec.gridHeight +
              " slots  ·  " +
              spec.maxMassKg +
              " kg  ·  " +
              target.name,
      );
      if (result.ok && result.baseZM)
        text(`Stacked ${result.baseZM} m above the floor`, "normal");
      // Keep a load-bearing container installed and visible. Hiding it to
      // preview an impossible move would leave the rest of the stack floating.
      if (!result.ok && result.code === "supporting_cargo") {
        text(result.message, "warning");
        button("submit", "Move container", () => {}, true);
        return view;
      }
      const onDeck =
        !!host &&
        target.id === deck.id &&
        Number.isFinite(coords.x) &&
        Number.isFinite(coords.y);
      if (host)
        button(
          "on-deck",
          "Place it by hand",
          () => {
            if (view.preview) startPreview(view.preview);
          },
          !onDeck,
          true,
        );
      if (decks.length > 1)
        button("deck", "Change deck  ·  " + target.name, () => {
          draft.deckId = decks[(decks.indexOf(target) + 1) % decks.length].id;
          navigate("placement");
        });
      if (!held)
        input(
          "label",
          "Label (optional)",
          draft.label,
          (v) => (draft.label = v),
        );
      input(
        "x",
        "Across  ·  " + bounds.minX + " to " + (bounds.maxX - footprint.width),
        draft.x,
        (v) => (draft.x = v),
      );
      input(
        "y",
        "Along  ·  " + bounds.minY + " to " + (bounds.maxY - footprint.height),
        draft.y,
        (v) => (draft.y = v),
      );
      button("rotate", "Turn it  ·  Now " + draft.turns * 90 + "°", () => {
        draft.turns = (draft.turns + 1) % 4;
        navigate("placement");
      });
      const clear =
        target.id === deck.id
          ? plan.clearance(
              deck,
              actor.localX,
              actor.localY,
              footprint.width,
              footprint.height,
              draft.turns,
            )
          : undefined;
      const placementIssue = !result.ok
        ? (placementReasons[result.code] ?? result.message)
        : clear && !clear(coords.x, coords.y)
          ? "Something stands there. Choose clear floor."
          : undefined;
      if (placementIssue || error) {
        if (placementIssue) text(placementIssue, "warning");
        button("suggest", "Find a free place nearby", () => {
          const proposed = suggestCargoCell(
            at,
            target.id,
            spec.sizeClass,
            draft.turns,
            bounds,
            holds,
            held?.id,
            clear,
            effectiveDeckClearHeightM(target.ceiling, plan.isPrefab),
          );
          if (proposed) {
            draft.x = String(proposed.x);
            draft.y = String(proposed.y);
            navigate("placement");
          } else {
            error = "No free place nearby. Try another room.";
            display.scroll(-Infinity);
            invalidate();
          }
        });
      }
      const onGrid = plan.onGrid(target, {
        sizeClass: spec.sizeClass,
        ...coords,
      });
      if (!placementIssue)
        text(
          spec.freightKind === "boxed-part"
            ? onGrid
              ? "On the cargo grid. Fit this part with Build on this station."
              : "Move this part onto a cargo grid to fit it."
            : onGrid
              ? "On the cargo grid: drones, beams and shops use what is in it."
              : "Beside the cargo grid: only people use what is in it.",
        );
      const unchanged =
        held &&
        held.deckId === target.id &&
        held.x === coords.x &&
        held.y === coords.y &&
        held.quarterTurns === coords.quarterTurns;
      if (held) {
        const args = {
          ...coords,
          containerId: held.id,
          expectedRevision: held.revision,
        };
        const crane =
          plan.tallHold &&
          result.ok &&
          holdLift(spec.sizeClass, held, { ...coords, baseZM: result.baseZM });
        commit(
          crane ? "Move by bridge crane" : "Move container",
          args,
          crane ? "Bridge crane moving container." : "Container moved.",
          (operationId) =>
            reducers.moveCargoContainer({ ...args, operationId }),
          !!placementIssue || unchanged,
          result.ok ? result.baseZM : undefined,
        );
      } else if (ship) {
        const args = {
          ...coords,
          shipId: ship.id,
          sizeClass: spec.sizeClass,
          label: draft.label.trim(),
          expectedRevision: ship.revision,
        };
        commit(
          "Place container",
          args,
          "Container placed.",
          (operationId) =>
            reducers.placeCargoContainer({ ...args, operationId }),
          !!placementIssue,
          result.ok ? result.baseZM : undefined,
        );
      }
      if (onDeck) {
        const problem =
          error ||
          placementIssue ||
          (unchanged
            ? "Move or turn it first."
            : !view.command && !pending
              ? "This container cannot be moved now."
              : undefined);
        view.preview = {
          supports: here,
          row: {
            baseZM: result.ok ? result.baseZM : (result.previewBaseZM ?? 0),
            ...coords,
            id: held?.id ?? "",
            shipId: actor.shipId,
            sizeClass: spec.sizeClass,
            revision: held?.revision ?? ship!.revision,
          },
          title: held?.label || draft.label.trim() || spec.displayName,
          width: footprint.width,
          height: footprint.height,
          problem,
          still: !!unchanged && !error && !placementIssue,
          onGrid,
          stamp: view.command?.stamp,
        };
      }
      return view;
    }
    const revisions = new Map(
      [...db.ownCarriedInventoryRevisions.iter()]
        .filter((r) => r.kind === "container")
        .map((r) => [r.id, r.revision]),
    );
    const grids = new Map(
      reachable.map((c) => [c.id, { ...c, name: c.name || "Ship storage" }]),
    );
    for (const c of db.ownInventoryContainers.iter()) {
      const revision = revisions.get(c.id);
      if (
        c.carried &&
        c.kind === "grid" &&
        revision !== undefined &&
        !grids.has(c.id)
      ) {
        grids.set(c.id, {
          ...c,
          name: c.name || "Carried",
          revision,
          placedObjectId: "",
        });
      }
    }
    const items = [
      ...[...db.ownInventoryItems.iter()].filter(
        (i) => !i.equipmentSlot && !visible.has(i.containerId),
      ),
      ...db.ownReachableCargoItems.iter(),
    ].filter((i) => grids.has(i.containerId));
    const nameOf = (i: (typeof items)[number]) =>
      nameText(itemDefinitionOf(i)?.name ?? i.definitionId) +
      gradeMark(i.definitionId, i.grade);
    const gridName = (id: string) => {
      const hold = holds.find((h) => h.id === id);
      return nameText(hold?.label || grids.get(id)?.name || "Storage");
    };
    if (page === "items") {
      view.title = "Transfer items";
      if (!reachable.length) text(accessHelp, "warning");
      else if (!items.length)
        text("No loose items in your bags or nearby cargo.");
      else {
        const grouped = new Map<string, typeof items>();
        for (const i of items) {
          if (!grouped.has(i.containerId)) grouped.set(i.containerId, []);
          grouped.get(i.containerId)!.push(i);
        }
        for (const [id, list] of grouped) {
          text(
            gridName(id) + "  ·  " + (visible.has(id) ? "Ship" : "Carried"),
            "normal",
          );
          for (const i of list) {
            button(
              "item-" + i.id,
              nameOf(i) +
                "  × " +
                i.quantity +
                "  ·  " +
                (i.x + 1) +
                ", " +
                (i.y + 1),
              () => {
                itemId = i.id;
                sourceId = id;
                quantity = String(i.quantity);
                navigate("destination");
              },
            );
          }
        }
      }
      return view;
    }
    const item = items.find(
      (i) => i.id === itemId && i.containerId === sourceId,
    );
    const source = grids.get(sourceId);
    if (!source || !item) {
      text("The item is not there any more. " + accessHelp, "warning");
      return view;
    }
    text(
      nameOf(item) + "  × " + item.quantity + "  ·  " + gridName(sourceId),
      "normal",
    );
    const parents = new Map(items.map((i) => [i.id, i.containerId]));
    function eligible(id: string) {
      if (id === sourceId || (!visible.has(sourceId) && !visible.has(id)))
        return false;
      const seen = new Set<string>();
      for (let parent = grids.get(id)?.parentItemId; parent;) {
        if (seen.has(parent) || parent === itemId) return false;
        seen.add(parent);
        parent = grids.get(parents.get(parent) ?? "")?.parentItemId;
      }
      return true;
    }
    if (page === "destination") {
      view.title = "Choose destination";
      button("change-item", "Change item", () => navigate("items"));
      const options = [...grids.values()].filter((g) => eligible(g.id));
      if (!options.length)
        text("No other storage in reach takes it. " + accessHelp, "warning");
      for (const g of options) {
        button(
          "to-" + g.id,
          gridName(g.id) +
            "  ·  " +
            g.width +
            " × " +
            g.height +
            "  ·  " +
            g.maxMassKg +
            " kg",
          () => {
            destinationId = g.id;
            manual = rotated = false;
            column = row = "1";
            navigate("transfer");
          },
        );
      }
      return view;
    }
    view.title = "Confirm transfer";
    button("change", "Change destination", () => navigate("destination"));
    const destination = grids.get(destinationId);
    if (!destination || !eligible(destinationId)) {
      text("You cannot reach that storage any more. " + accessHelp, "warning");
      return view;
    }
    text(
      "To " +
        gridName(destinationId) +
        "  ·  " +
        destination.width +
        " × " +
        destination.height +
        " slots  ·  " +
        destination.maxMassKg +
        " kg",
    );
    if (item.quantity > 1)
      input(
        "quantity",
        "Quantity",
        quantity,
        (v) => (quantity = v),
        item.quantity,
      );
    const amount = integer(quantity);
    const invalidQuantity =
      !Number.isInteger(amount) || amount < 1 || amount > item.quantity;
    if (invalidQuantity)
      text("Choose between 1 and " + item.quantity + " items.", "warning");
    button(
      "mode",
      manual ? "Find a slot for me" : "Choose the slot yourself",
      () => {
        manual = !manual;
        navigate("transfer");
      },
    );
    if (manual) {
      input("column", "Column", column, (v) => (column = v), destination.width);
      input("row", "Row", row, (v) => (row = v), destination.height);
      button("turn-item", rotated ? "Turned on its side" : "Upright", () => {
        rotated = !rotated;
        navigate("transfer");
      });
    }
    const args = {
      itemId: item.id,
      sourceContainerId: source.id,
      destinationContainerId: destination.id,
      quantity: amount,
      x: manual ? integer(column) - 1 : -1,
      y: manual ? integer(row) - 1 : -1,
      rotated: manual && rotated,
      // transferBetweenContainers uses the manifest revision for placed
      // cargo and the scope revision for other roots. Check both at click.
      expectedSourceRevision:
        holds.find((h) => h.id === source.id)?.revision ?? source.revision,
      expectedDestinationRevision:
        holds.find((h) => h.id === destination.id)?.revision ??
        destination.revision,
    };
    const invalidCell =
      manual &&
      !(
        args.x >= 0 &&
        args.y >= 0 &&
        args.x < destination.width &&
        args.y < destination.height
      );
    if (invalidCell) text("That slot is outside the storage.", "warning");
    const preview =
      invalidCell || invalidQuantity
        ? undefined
        : cargoTransferPreview(source, destination, items, args);
    if (preview && !preview.ok) text(preview.message, "warning");
    else if (preview?.ok && preview.mergeTargetItemId)
      text(
        "Joins the stack there: " + preview.destinationQuantity + " in all.",
      );
    commit(
      "Transfer items",
      {
        ...args,
        available: item.quantity,
        definition: item.definitionId,
        sourceScope: source.revision,
        destinationScope: destination.revision,
      },
      "Moved.",
      (operationId) =>
        reducers.transferBetweenContainers({ ...args, operationId }),
      invalidCell || invalidQuantity || preview?.ok === false,
    );
    return view;
  }
  function startDrag(drag: NonNullable<CargoServiceHost["drag"]>) {
    const row = [...db.ownShipCargoContainers.iter()].find(
      (r) => r.id === drag.containerId,
    );
    const spec = row && cargoContainerSpec(row.sizeClass);
    direct = true;
    if (row && spec?.mountKind === "floor") {
      draft = {
        containerId: row.id,
        deckId: row.deckId,
        sizeClass: row.sizeClass,
        x: String(row.x),
        y: String(row.y),
        turns: row.quarterTurns,
        label: row.label,
      };
      page = "placement";
      const view = read();
      if (view.preview) {
        startPreview(view.preview, drag);
        if (editor) return;
      }
      const reason = view.rows.find(
        (r) =>
          r.kind === "text" && (r.tone === "warning" || r.tone === "error"),
      );
      host?.reject?.(
        reason?.kind === "text"
          ? reason.text
          : "Wait for the deck to finish loading and try again.",
      );
    }
    close();
  }
  if (host?.drag) startDrag(host.drag);
  return {
    display,
    dispose() {
      disposed = true;
      endPreview();
      generation++;
    },
  };
}
