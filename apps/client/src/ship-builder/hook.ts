import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DbConnection } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import { readServerAnswer } from "@sidereal/sim/server-answer";
import type { ShipsAtCounter } from "@sidereal/sim/ship-build-quote";
import type { DeveloperDoor } from "../developer/hook";
import { createOperationId } from "../operation-id";
import { purse } from "../wallet-service";
import type { ShipBuilder, ShipBuilderCalls, ShipBuilderHost } from "./mode";

type Door = Pick<
  DeveloperDoor,
  "connection" | "current" | "canvas" | "hud" | "scene" | "builtKey"
> & {
  readonly renderer: {
    readonly current:
      | (NonNullable<ReturnType<ShipBuilderHost["renderer"]>> & {
          update(state: SceneState): void;
        })
      | null;
  };
  readonly showStore: DeveloperDoor["showStore"];
  readonly refresh: () => void;
  /** The builder is on the picture: the counter's window goes away. */
  readonly opened: () => void;
};
const callsOf = (c: DbConnection): ShipBuilderCalls => ({
  connected: () => c.isActive,
  tryDraft: (args) => c.reducers.startDraftFlight(args),
  fly: (args) => c.procedures.flyDraft({ ...args, brake: !!args.brake }),
  leaveTrial: (args) => c.reducers.leaveDraftFlight(args),
  ships: () => c.procedures.shipsAtCounter({}),
  choose: (args) => c.reducers.chooseStationShip(args),
  bring: (args) => c.reducers.bringShipParts(args),
  change: (args) => c.reducers.changeShip(args),
  upgrade: (args) => c.reducers.upgradeChangedShip(args),
  startQueue: (args) => c.reducers.startShipBuildQueue(args),
  stampPad: (args) => c.reducers.stampHomePad(args),
  startNew: (args) => c.reducers.startNewShip(args),
  cancelQueue: (args) => c.reducers.cancelShipBuildQueue(args),
});

/** The ship builder (#985): the part of it that every player has. */
export function useShipBuilder(door: Door) {
  const now = useRef(door);
  now.current = door;
  const mode = useRef<ShipBuilder | undefined>(undefined),
    opening = useRef(false);
  const [active, setActive] = useState(false);
  const draw = useCallback(() => {
    const { renderer, scene } = now.current;
    mode.current?.practice()?.audio(scene.current);
    renderer.current?.update(
      mode.current ? mode.current.scene(scene.current) : scene.current,
    );
  }, []);
  /** Throws why it stays shut. */
  const open = useCallback(async () => {
    const { connection } = now.current,
      c = connection.current;
    if (opening.current || mode.current || !c?.isActive) return;
    opening.current = true;
    try {
      const [{ openShipBuilder, shipToBuild }, text] = await Promise.all([
        import("./mode"),
        callsOf(c).ships(),
      ]);
      const answer = readServerAnswer<ShipsAtCounter>(text),
        first = shipToBuild(answer);
      if ("why" in first) throw Error(first.why);
      const { renderer, canvas, hud, showStore, opened } = now.current;
      if (!renderer.current || !canvas.current) return;
      mode.current = openShipBuilder(
        {
          calls: () => {
            const live = connection.current;
            return live?.isActive ? callsOf(live) : undefined;
          },
          renderer: () => renderer.current ?? undefined,
          covered: canvas.current,
          game: () => now.current.scene.current,
          built: () =>
            !!mode.current &&
            now.current.builtKey.current === mode.current.vessel().key,
          own: (id) =>
            [...(connection.current?.db.ownStationFreight.iter() ?? [])]
              .filter(
                (g) =>
                  g.stationId === answer.stationId && g.definitionId === id,
              )
              .reduce((sum, g) => sum + g.quantity, 0),
          purse: () =>
            connection.current
              ? purse(connection.current, "credits")?.balance
              : undefined,
          queue: (shipId) =>
            [...(connection.current?.db.ownShipBuildQueue.iter() ?? [])].find(
              (q) => q.shipId === shipId,
            ),
          newOperation: createOperationId,
          changed: (what) => {
            if (what === "place") now.current.refresh();
            draw();
          },
          closed: () => {
            mode.current = undefined;
            const { hud, showStore, refresh } = now.current;
            hud.current?.setVisible(true);
            showStore(undefined);
            setActive(false);
            draw();
            refresh();
          },
        },
        answer,
        first,
      );
      hud.current?.setVisible(false);
      showStore(mode.current.store);
      setActive(true);
      opened();
    } finally {
      opening.current = false;
    }
  }, [draw]);
  // A new connection selects its own ships; the bench stays empty while the builder is open.
  const { current } = door;
  useEffect(() => {
    if (active && mode.current) now.current.showStore(mode.current.store);
  }, [active, current]);
  useEffect(() => () => mode.current?.close(), []);
  return useMemo(
    () => ({
      active,
      open,
      /** What the renderer draws in place of the game's own view. */
      scene: (game: SceneState) => mode.current?.scene(game) ?? game,
      vessel: () => mode.current?.vessel(),
      builtVesselId: () => mode.current?.builtVesselId(),
      practice: () => mode.current?.practice(),
    }),
    [active, open],
  );
}
