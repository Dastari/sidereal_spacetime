/** Airlock command and return wires are pairs. Pick physical doors and button
 * actions rather than requiring a designer to recognise internal port ids. */
import {
  deriveInterior,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SHIP_LOGIC_LIMITS } from "@sidereal/content/ship-logic";
import {
  airlockCircuits,
  wallButtons,
  type LockCircuit,
  type LockSignal,
  type VesselFittingCommand,
} from "@sidereal/sim/vessel-fittings";
import type { PaletteCommand } from "@sidereal/canvas-ui/kit";

const signals: Record<LockSignal, string> = {
  cycle: "Cycle",
  open_inner: "Open inside",
  open_outer: "Open outside",
};

export function chooseAirlock(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  choose: (title: string, items: readonly PaletteCommand[]) => void,
  commit: (command: VesselFittingCommand) => void,
) {
  const locks = airlockCircuits(doc);
  const buttons = wallButtons(doc, catalog);
  const doors = deriveInterior(doc, 0, catalog).doors.filter((d) => {
    const m = doc.mounts.find((m) => m.id === d.id);
    return (
      d.type !== "door.forcefield" && (!m || catalog.get(m.component)?.dataPort)
    );
  });
  const describe = (id: string) => {
    const d = doors.find((d) => d.id === id);
    return d
      ? `Door ${doors.indexOf(d) + 1} · ${(d.a[0] + d.b[0]) / 2}, ${(d.a[1] + d.b[1]) / 2} m`
      : "Missing door";
  };
  const rooms = (id: string) =>
    doors
      .find((d) => d.id === id)
      ?.rooms.map(
        (r) => doc.rooms.find((room) => room.id === r)?.label ?? "Outside",
      )
      .join(" / ");
  const available = (id: string, lock?: string) =>
    !buttons.some((b) => b.doors.includes(id)) &&
    !locks.some(
      (l) => l.id !== lock && (l.outer === id || l.inner.includes(id)),
    );
  const inside = (outer: string, lock?: string) =>
    doors.filter(
      (d) =>
        !d.exterior &&
        available(d.id, lock) &&
        d.rooms.some(
          (room) =>
            room && doors.find((o) => o.id === outer)?.rooms.includes(room),
        ),
    );
  const save = (c: LockCircuit) => commit({ do: "airlock-doors", ...c });
  const option = (
    id: string,
    label: string,
    run: () => void,
    detail?: string,
    disabledReason?: string,
  ): PaletteCommand => ({ id, label, run, detail, disabledReason });
  function chooseOuter(lock?: LockCircuit) {
    const rows = doors
      .filter((d) => d.exterior && available(d.id, lock?.id))
      .map((d) => {
        const choices = inside(d.id, lock?.id);
        return option(
          d.id,
          describe(d.id),
          () =>
            choose(
              "Choose the inner door",
              choices.map((i) =>
                option(
                  i.id,
                  describe(i.id),
                  () =>
                    save({
                      id: lock?.id,
                      outer: d.id,
                      inner: [i.id],
                      cycleS: lock?.cycleS ?? SHIP_LOGIC_LIMITS.cycleDefaultS,
                    }),
                  rooms(i.id),
                ),
              ),
            ),
          rooms(d.id),
          !choices.length ? "No free inner door" : undefined,
        );
      });
    choose(
      "Choose the outer door",
      rows.length
        ? rows
        : [option("back", "Back to airlocks", menu, "No free outer door")],
    );
  }
  function edit(lock: LockCircuit & { id: string }, n: number) {
    const inputs = buttons.map((b, i) => {
      const request = doc.logic?.links.find(
        (l) =>
          l.from.device === b.id &&
          l.to.device === lock.id &&
          l.from.port === "pressed",
      );
      const name = `Button ${i + 1} · ${b.at.join(", ")} m · ${b.normal}`;
      return {
        ...option(
          b.id,
          name,
          () =>
            choose("Replace this button’s wires", [
              ...Object.entries(signals).map(([signal, label]) =>
                option(
                  signal,
                  label,
                  () =>
                    commit({
                      do: "airlock-button",
                      id: b.id,
                      controller: lock.id,
                      signal: signal as LockSignal,
                    }),
                  `Airlock ${n} · includes status light`,
                ),
              ),
              ...(request
                ? [
                    option("disconnect", "Disconnect button", () =>
                      commit({ do: "button-doors", id: b.id, doors: [] }),
                    ),
                  ]
                : []),
            ]),
          request ? signals[request.to.port as LockSignal] : b.name,
        ),
        group: request ? "Connected buttons" : "Other buttons",
      };
    });
    const choices = inside(lock.outer, lock.id);
    choose(`Airlock ${n} · ${lock.cycleS} s per stage`, [
      option(
        "time",
        "Stage duration",
        () =>
          choose(
            "Choose whole seconds",
            Array.from({ length: SHIP_LOGIC_LIMITS.cycleMaxS }, (_, i) => {
              const whole = i + 1;
              return option(String(whole), whole + " s", () =>
                choose(
                  "Choose the exact duration",
                  Array.from(
                    { length: whole === SHIP_LOGIC_LIMITS.cycleMaxS ? 1 : 10 },
                    (_, j) => {
                      const cycleS = whole + j / 10;
                      return option(String(j), cycleS + " s", () =>
                        save({ ...lock, cycleS }),
                      );
                    },
                  ),
                ),
              );
            }),
          ),
        lock.cycleS + " s",
      ),
      option(
        "outer",
        "Replace door pair",
        () => chooseOuter(lock),
        describe(lock.outer),
      ),
      ...choices.map((d) => {
        const connected = lock.inner.includes(d.id);
        return {
          ...option(
            d.id,
            (connected ? "Disconnect " : "Connect ") + describe(d.id),
            () =>
              save({
                ...lock,
                inner: connected
                  ? lock.inner.filter((i) => i !== d.id)
                  : [...lock.inner, d.id],
              }),
            rooms(d.id),
            connected && lock.inner.length === 1
              ? "Keep one inner door"
              : !connected && lock.inner.length >= 4
                ? "Four inner doors already"
                : undefined,
          ),
          group: "Inner doors and state returns",
        };
      }),
      ...inputs,
      {
        ...option("remove", "Remove controller", () =>
          choose("Remove this airlock’s controls?", [
            option("back", "Keep controller", () => edit(lock, n)),
            option(
              "confirm",
              "Release doors and buttons",
              () => commit({ do: "remove-airlock", id: lock.id }),
              "The doors will no longer interlock",
            ),
          ]),
        ),
        group: "Disconnect all wires",
      },
    ]);
  }
  function menu() {
    choose("Airlock wiring", [
      ...locks.map((l, i) =>
        option(
          l.id,
          `Airlock ${i + 1} · ${l.cycleS} s`,
          () => edit(l, i + 1),
          describe(l.outer),
        ),
      ),
      option(
        "new",
        "New controller",
        () => chooseOuter(),
        "Pair an outer and inner door",
      ),
    ]);
  }
  menu();
}
