import { gradeMark } from "@sidereal/content/material-stock";
import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import {
  ammoRefillSpec,
  isCompatibleAmmoItem,
  weaponSupplySummary,
} from "@sidereal/content/weapon-ammunition";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import {
  itemDefinitionOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import type { DbConnection } from "@sidereal/net";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import {
  firstInventoryPlacement,
  type InventoryLocation,
} from "@sidereal/sim/inventory";
import { implicitPin } from "@sidereal/sim/pinned-definitions";
import { createMedkitClock } from "./medkit-use";
import { createOperationId } from "./operation-id";

const sections = {
  home: "Inventory operations",
  nearby: "Nearby items",
  use: "Use supplies",
  wear: "Unequip gear",
  stacks: "Split or merge stacks",
  liquids: "Transfer liquid",
};
type Section = keyof typeof sections;
type Action = (operationId: string) => Promise<unknown>;
type View = { title: string; rows: ServiceRow[]; pending: boolean };
const litres = (n: number) => Number(n.toPrecision(9)) + " L";

/** Display only the actor's filtered projections. Confirmations send intents
 * with the revisions that were visible when the button was drawn. */
export function openInventoryOperations(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  initial?: string | { section: "stacks" | "liquids" | "weapon"; id: string },
) {
  const { db, reducers } = connection;
  let section: Section =
      typeof initial === "string" || initial?.section === "weapon"
        ? "use"
        : (initial?.section ?? "home"),
    selected = typeof initial === "string" ? initial : (initial?.id ?? ""),
    weapon = typeof initial === "object" && initial.section === "weapon",
    quantity = "1",
    error = "",
    notice = "";
  let disposed = false,
    pending = false,
    generation = 0;
  const medkitClock = createMedkitClock();
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let splitKey = "";
  const splitFits = new Map<string, InventoryLocation>();
  const display = createServiceWindow(() => read(), close);
  function navigate(next: Section, id = "") {
    if (disposed || pending) return;
    generation++;
    section = next;
    weapon = false;
    selected = id;
    quantity = "1";
    error = notice = "";
    display.scroll(-Infinity);
    invalidate();
  }

  // Read the current views again at click time. A stale hit must never fall
  // through to a replacement item, different volume or updated revision.
  async function submit(id: string, stamp: string, epoch: number) {
    if (disposed || pending || epoch !== generation || !connection.isActive)
      return;
    const commands = new Map<string, Action>();
    read(commands);
    const run = commands.get(id + "|" + stamp);
    if (!run) {
      error = "Inventory or reach changed. Check the current selection.";
      invalidate();
      return;
    }
    generation++;
    pending = true;
    error = notice = "";
    invalidate();
    try {
      const result = await run(createOperationId());
      if (disposed) return;
      // Never put another stack's use action under a just-confirmed shortcut.
      if (section === "use" && selected) section = "home";
      weapon = false;
      selected = "";
      quantity = "1";
      notice = typeof result === "string" ? result : "Inventory updated.";
      display.scroll(-Infinity);
    } catch (reason) {
      if (!disposed)
        error = reason instanceof Error ? reason.message : String(reason);
    } finally {
      pending = false;
      if (!disposed) invalidate();
    }
  }

  function read(commands?: Map<string, Action>): View {
    const rows: ServiceRow[] = [],
      view = { title: sections[section], rows, pending };
    const text = (
      value: string,
      tone: "normal" | "warning" | "error" | "muted" = "muted",
    ) => rows.push({ kind: "text", text: value, tone });
    const state =
      connection.isActive && !disposed
        ? [...db.ownInventoryState.iter()][0]
        : undefined;
    if (!state) {
      text("Waiting for your inventory…", "warning");
      return view;
    }
    const revision = state.revision;
    const epoch = generation;
    const button = (
      id: string,
      label: string,
      run: () => void,
      disabled = false,
      primary = false,
    ) =>
      rows.push({
        kind: "button",
        id: "inventory-op-" + id,
        text: label,
        primary,
        disabled: disabled || pending,
        run: () => {
          if (!disposed && !disabled && !pending && epoch === generation) run();
        },
      });
    const action = (
      id: string,
      label: string,
      run: Action,
      extra = "",
      disabled = false,
    ) => {
      const stamp = [state.pocketsId, revision, quantity, extra].join(":");
      if (!disabled && !pending) commands?.set(id + "|" + stamp, run);
      button(id, label, () => void submit(id, stamp, epoch), disabled, true);
    };
    const input = (label: string, maxQuantity?: number) => {
      if (pending) return;
      rows.push({
        kind: "input",
        id: "inventory-amount-" + selected,
        label,
        value: quantity,
        max: 12,
        maxQuantity,
        change: (value) => {
          if (disposed || pending || epoch !== generation) return;
          quantity = value;
          error = notice = "";
          invalidate();
        },
      });
    };
    if (section !== "home")
      button(
        "back",
        selected
          ? section === "liquids"
            ? "Change source"
            : section === "use"
              ? "All supplies"
              : "Choose another stack"
          : "All inventory operations",
        () => navigate(selected ? section : "home"),
      );
    if (error) text(error, "error");
    if (pending) text("Waiting for confirmation…", "normal");
    else if (notice) text(notice, "normal");

    const items = [...db.ownInventoryItems.iter()];
    const containers = [...db.ownInventoryContainers.iter()];
    const byId = new Map(containers.map((c) => [c.id, c]));
    const parentIds = new Set(containers.map((c) => c.parentItemId));
    const carried = items.filter(
      (i) => i.equipmentSlot || byId.get(i.containerId)?.carried,
    );
    const equipped = items.filter((i) => i.equipmentSlot);
    const supplies = carried.filter(
      (i) =>
        (Object.hasOwn(CONSUMABLE_EFFECTS, i.definitionId) ||
          ammoRefillSpec(i.definitionId)?.supplyKind === "magazine") &&
        !parentIds.has(i.id),
    );
    const stacks = items.filter((i) => {
      const c = byId.get(i.containerId);
      return (
        !i.equipmentSlot &&
        c?.kind === "grid" &&
        !c.placementId.startsWith("ground:") &&
        !parentIds.has(i.id) &&
        (itemDefinitionOf(i)?.maxStack ?? 1) > 1
      );
    });
    const ground = [...db.visibleGroundItems.iter()].filter((i) => i.reachable);
    const name = (i: { id: string; definitionId: string; grade?: number }) =>
      (itemDefinitionOf(i)?.name ?? i.definitionId) +
      gradeMark(i.definitionId, i.grade);
    const slot = (i: (typeof items)[number]) =>
      i.equipmentSlot ||
      (byId.get(i.containerId)?.name ?? "Storage") +
        " " +
        (i.x + 1) +
        "," +
        (i.y + 1);
    const reservoirs = () => {
      const revisions = new Map(
        [...db.ownCarriedInventoryRevisions.iter()]
          .filter((r) => r.kind === "container")
          .map((r) => [r.id, r.revision]),
      );
      return [
        ...containers
          .filter((c) => c.kind === "liquid")
          .map((c) => ({ ...c, revision: revisions.get(c.id) })),
        ...[...db.ownReachableCargoContainers.iter()]
          .filter((c) => c.kind === "liquid")
          .map((c) => ({ ...c, carried: false })),
      ].filter((c) => c.revision !== undefined);
    };
    if (section === "home") {
      text(
        "Carrying " +
          state.carriedMassKg.toFixed(1) +
          " / " +
          state.carryLimitKg.toFixed(1) +
          " kg",
        "normal",
      );
      const category = (page: Section, detail: string) =>
        button(page, sections[page] + "  ·  " + detail, () => navigate(page));
      category("nearby", ground.length + " in reach");
      category(
        "use",
        supplies.reduce((n, i) => n + i.quantity, 0) + " carried",
      );
      category("wear", equipped.length + " equipped");
      category("stacks", stacks.length + " eligible");
      const tanks = reservoirs();
      category(
        "liquids",
        tanks.length + (tanks.length === 1 ? " reservoir" : " reservoirs"),
      );
      if (ground.length) {
        text("Within reach", "normal");
        text(
          ground
            .slice(0, 3)
            .map((i) => name(i) + " ×" + i.quantity)
            .join(" · ") + (ground.length > 3 ? " …" : ""),
        );
      }
      if (tanks.length) {
        text("Reservoirs", "normal");
        for (const tank of tanks.slice(0, 3))
          text(
            tank.name +
              " · " +
              litres(tank.amountLitres) +
              " / " +
              litres(tank.capacityLitres) +
              " " +
              tank.liquidType,
          );
      }
    } else if (section === "nearby") {
      text(
        "Pick up into your backpack or pockets. An empty back slot takes a backpack first.",
      );
      if (!ground.length)
        text("Move closer to a dropped item on this deck.", "warning");
      for (const i of ground) {
        action(
          "pickup-" + i.id,
          "Pick up " + name(i) + " ×" + i.quantity,
          (operationId) =>
            reducers.pickupGroundItem({
              itemId: i.id,
              containerId: i.containerId,
              expectedContainerRevision: i.containerRevision,
              destinationContainerId: "",
              expectedRevision: revision,
              operationId,
            }),
          i.containerId + ":" + i.containerRevision,
        );
      }
    } else if (section === "wear") {
      text(
        "Stow in your backpack or pockets. A backpack goes into pockets only.",
      );
      if (!equipped.length) text("No gear equipped.");
      for (const i of equipped)
        action(
          "unequip-" + i.id,
          "Unequip " + name(i) + " · " + i.equipmentSlot,
          (operationId) =>
            reducers.unequipInventoryItem({
              itemId: i.id,
              destinationContainerId: "",
              expectedRevision: revision,
              operationId,
            }),
        );
    } else if (section === "use") {
      const targets = carried.filter(
        (i) => weaponDefinitionOf(i) && (!weapon || i.id === selected),
      );
      const choices = weapon
        ? supplies.filter((i) =>
            targets.some((target) =>
              isCompatibleAmmoItem(target.definitionId, i.definitionId),
            ),
          )
        : selected
          ? supplies.filter((item) => item.id === selected)
          : supplies;
      if (selected && !choices.length) {
        text(
          weapon
            ? "Weapon or compatible supply no longer carried."
            : "This supply is no longer carried.",
          "warning",
        );
        return view;
      }
      const vitals = [...db.ownCharacterVitals.iter()][0],
        held = [...db.ownCombat.iter()][0];
      if (!supplies.length)
        text("Carry a medkit, power cell or ammunition pack to use it.");
      if (vitals?.state === "dead") {
        text("Supplies unavailable while incapacitated.", "warning");
        return view;
      }
      if (vitals)
        text("Health " + Math.floor(vitals.health) + " / " + vitals.maxHealth);

      for (const item of choices) {
        const effect = CONSUMABLE_EFFECTS[item.definitionId];
        const use = (targetItemId: string, label: string, disabled: boolean) =>
          action(
            "use-" + item.id + "-" + targetItemId,
            label,
            (operationId) =>
              reducers
                .useInventoryItem({
                  itemId: item.id,
                  targetItemId,
                  expectedRevision: revision,
                  operationId,
                })
                // A medkit is not used up yet: its use only began.
                .then(() =>
                  effect?.kind === "heal_self"
                    ? "Using the " + name(item).toLowerCase() + "."
                    : undefined,
                ),
            "",
            disabled,
          );
        text(name(item) + " ×" + item.quantity + " · " + slot(item), "normal");
        if (effect?.kind === "heal_self") {
          const full = !vitals || vitals.health >= vitals.maxHealth;
          const own = [...db.ownMedkitUse.iter()][0];
          const medkit = medkitClock.read(own, own?.characterId);
          const wait = Math.ceil(
            ((medkit?.wait?.readyAt ?? 0) - performance.now()) / 1000,
          );
          const busy = !!medkit?.use || wait > 0;
          use(
            "",
            !vitals
              ? "Waiting for health"
              : medkit?.use
                ? "Already using a medkit"
                : wait > 0
                  ? "Next medkit in " + wait + " s"
                  : full
                    ? "Health full"
                    : "Restore up to " +
                      effect.healAmount +
                      " health · takes " +
                      effect.useMs / 1000 +
                      " s",
            full || busy,
          );
          // Count the seconds down without waiting for another change.
          if (busy && !refresh)
            refresh = setTimeout(() => {
              refresh = undefined;
              if (!disposed) invalidate();
            }, 250);
        } else if (effect?.kind === "substance") use("", "Drink it now", false);
        else if (effect?.kind === "ship_air") {
          if (
            effect.service === "water" &&
            held?.weaponDefinitionId === "fire-extinguisher"
          )
            use(
              held.weaponItemId,
              "Refill fire extinguisher",
              held.energy >= held.capacity,
            );
          use("", effect.label, false);
        } else if (effect?.kind === "suit_oxygen") {
          const suit = [...db.ownEvaSuit.iter()][0],
            full =
              !suit ||
              suit.oxygenLitres > EVA_SUIT_RESOURCES.maxOxygenLitres - 1;
          use(
            "",
            full ? "Suit oxygen full" : "Fill the oxygen of your suit",
            full,
          );
        } else {
          const matches = targets.filter((target) =>
            isCompatibleAmmoItem(target.definitionId, item.definitionId),
          );
          const magazine =
            ammoRefillSpec(item.definitionId)?.supplyKind === "magazine";
          if (!matches.length) text("No compatible equipment carried.");
          for (const target of matches) {
            const load =
              held?.weaponItemId === target.id
                ? weaponSupplySummary(
                    target.definitionId,
                    held.energy,
                    held.capacity,
                    held.shotCost,
                  )
                : undefined;
            const full = !!load && load.current >= load.max;
            use(
              target.id,
              (magazine
                ? full
                  ? "Magazine full · "
                  : "Reload "
                : full
                  ? "Fully charged · "
                  : "Recharge ") +
                name(target) +
                " · " +
                slot(target),
              full,
            );
          }
        }
      }
    } else if (section === "stacks") {
      const source = stacks.find((i) => i.id === selected);
      if (!source) {
        if (selected) text("This stack is no longer available.", "warning");
        if (!stacks.length) text("No stackable items in reach.");
        for (const i of stacks)
          button(
            "stack-" + i.id,
            name(i) + " ×" + i.quantity + " · " + slot(i),
            () => navigate("stacks", i.id),
          );
        return view;
      }
      text(
        name(source) + " ×" + source.quantity + " · " + slot(source),
        "normal",
      );
      if (source.quantity > 1) {
        input(
          "Quantity to split · 1 to " + (source.quantity - 1),
          source.quantity - 1,
        );
        const splitQuantity = Number(quantity);
        if (
          !/^\d+$/.test(quantity) ||
          splitQuantity < 1 ||
          splitQuantity >= source.quantity
        )
          text("Enter a whole number smaller than the stack.", "warning");
        else {
          // A changed inventory revision or a newly reachable container
          // invalidates the preview. Always re-plan on a real click.
          const key = [
            state.pocketsId,
            revision,
            source.id,
            splitQuantity,
            ...containers.map((c) => c.id),
          ].join(":");
          if (commands || key !== splitKey) {
            splitKey = key;
            splitFits.clear();
            // A transient candidate is only used by the shared grid planner.
            // The reducer assigns the actual child UUID after validating the split.
            const child = {
              ...source,
              id: "split-preview",
              quantity: splitQuantity,
            };
            const snapshot = {
              containers,
              items: [
                ...items.map((i) =>
                  i.id === source.id
                    ? { ...i, quantity: i.quantity - splitQuantity }
                    : i,
                ),
                child,
              ],
            };
            const definition = (i: { id: string; definitionId: string }) =>
              itemDefinitionOf(i.id === child.id ? source : i);
            if (items.every((i) => definition(i)))
              for (const dest of containers) {
                if (
                  dest.kind !== "grid" ||
                  dest.placementId.startsWith("ground:")
                )
                  continue;
                const fit = firstInventoryPlacement(
                  snapshot,
                  definition,
                  LIQUID_DENSITY_KG_PER_LITRE,
                  state.pocketsId,
                  state.carryLimitKg,
                  child.id,
                  dest.id,
                );
                if (fit) splitFits.set(dest.id, fit);
              }
          }
          for (const [id, fit] of splitFits) {
            const dest = byId.get(id)!;
            action(
              "split-" + source.id + "-" + dest.id,
              "Split " +
                splitQuantity +
                " into " +
                dest.name +
                " · " +
                (fit.x + 1) +
                "," +
                (fit.y + 1),
              (operationId) =>
                reducers.splitInventoryStack({
                  itemId: source.id,
                  splitQuantity,
                  destinationContainerId: dest.id,
                  x: fit.x,
                  y: fit.y,
                  rotated: fit.rotated,
                  expectedRevision: revision,
                  operationId,
                }),
              [fit.x, fit.y, fit.rotated].join(","),
            );
          }
          if (!splitFits.size)
            text("No free grid space with enough capacity.", "warning");
        }
      }
      const pins = new Map(
        [...db.ownItemDefinitionPins.iter()].map((p) => [p.itemId, p]),
      );
      const pin = (i: typeof source) => {
        const explicit = pins.get(i.id);
        return explicit?.definitionId === i.definitionId
          ? explicit
          : implicitPin(i.definitionId);
      };
      const a = pin(source);
      let matches = 0;
      for (const target of stacks) {
        if (
          target.id === source.id ||
          target.definitionId !== source.definitionId ||
          target.grade !== source.grade
        )
          continue;
        const b = pin(target);
        if (
          a.itemRevision !== b.itemRevision ||
          a.weaponRevision !== b.weaponRevision
        )
          continue;
        const move = Math.min(
          source.quantity,
          (itemDefinitionOf(target)?.maxStack ?? 1) - target.quantity,
        );
        if (move <= 0) continue;
        if (!matches)
          text("Merge fills the other stack up to its limit.", "normal");
        matches++;
        action(
          "merge-" + source.id + "-" + target.id,
          "Merge " +
            move +
            " into " +
            slot(target) +
            " · " +
            target.quantity +
            " → " +
            (target.quantity + move),
          (operationId) =>
            reducers.mergeInventoryStacks({
              sourceItemId: source.id,
              targetItemId: target.id,
              expectedRevision: revision,
              operationId,
            }),
        );
      }
      if (!matches) text("No matching stack has room.");
    } else {
      const tanks = reservoirs(),
        source = tanks.find((c) => c.id === selected);
      const tankName = (c: (typeof tanks)[number]) => {
        const parent = items.find((i) => i.id === c.parentItemId);
        const location = parent
          ? slot(parent)
          : c.carried
            ? "carried"
            : "nearby";
        const duplicate = tanks.filter((t) => t.name === c.name);
        const serial =
          duplicate.length > 1 ? " " + (duplicate.indexOf(c) + 1) : "";
        return c.name + serial + " · " + location;
      };
      const targets = (c: (typeof tanks)[number]) =>
        tanks.filter(
          (t) =>
            t.id !== c.id &&
            t.capacityLitres > t.amountLitres &&
            (t.liquidType === c.liquidType ||
              (!t.liquidType && t.amountLitres === 0)),
        );
      if (!source) {
        if (selected) text("Reservoir no longer in reach.", "warning");
        text(
          "Choose a source. Only matching or empty reservoirs can receive liquid.",
        );
        let canTransfer = false;
        for (const c of tanks) {
          const usable =
            c.amountLitres > 0 &&
            Object.hasOwn(LIQUID_DENSITY_KG_PER_LITRE, c.liquidType) &&
            targets(c).length > 0;
          canTransfer ||= usable;
          button(
            "tank-" + c.id,
            tankName(c) + " · " + litres(c.amountLitres),
            () => navigate("liquids", c.id),
            !usable,
          );
        }
        if (!canTransfer)
          text(
            "Bring a supply and a compatible reservoir with free capacity within reach.",
            "warning",
          );
        return view;
      }
      if (
        !Object.hasOwn(LIQUID_DENSITY_KG_PER_LITRE, source.liquidType) ||
        source.amountLitres <= 0
      ) {
        text("Choose a reservoir containing liquid.", "warning");
        return view;
      }
      text(
        tankName(source) +
          " · " +
          litres(source.amountLitres) +
          " " +
          source.liquidType,
        "normal",
      );
      input("Amount in litres");
      const volume = Number(quantity);
      if (
        !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(quantity) ||
        !(volume > 0) ||
        volume > source.amountLitres
      ) {
        text("Enter a positive amount within the source volume.", "warning");
        return view;
      }
      const destinations = targets(source);
      if (!destinations.length)
        text("No compatible reservoir has room.", "warning");
      for (const dest of destinations) {
        const free = dest.capacityLitres - dest.amountLitres;
        text(tankName(dest) + " · " + litres(free) + " free");
        action(
          "pour-" + source.id + "-" + dest.id,
          "Transfer " + litres(volume) + " to " + dest.name,
          (operationId) =>
            reducers.transferLiquid({
              sourceContainerId: source.id,
              destinationContainerId: dest.id,
              litres: volume,
              expectedSourceRevision: source.revision!,
              expectedDestinationRevision: dest.revision!,
              expectedCharacterRevision: revision,
              operationId,
            }),
          source.revision + ":" + dest.revision,
          volume > free + 1e-9,
        );
      }
    }
    return view;
  }
  return {
    display,
    dispose() {
      disposed = true;
      generation++;
      clearTimeout(refresh);
    },
  };
}
