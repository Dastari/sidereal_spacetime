import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { DbConnection, SharedWorldStore } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import { syncVisibleStationPlans } from "../station-plan-loader";
import type { Scene } from "@sidereal/scripting/rules";
import type { DeveloperCalls, DeveloperHost, DeveloperMode } from "./mode";

/**
 * The only part of developer mode (#876) that every player has. It asks the server once for each
 * connection whether this account may use it; an ordinary account hears "nothing", and neither
 * the menu entry, the key nor the download exists for it.
 */
export interface DeveloperDoor {
  readonly connection: RefObject<DbConnection | null>;
  readonly current: DbConnection | null;
  readonly ready: boolean;
  readonly entered: boolean;
  readonly canvas: RefObject<HTMLCanvasElement | null>;
  readonly renderer: RefObject<
    | (ReturnType<DeveloperHost["renderer"]> & {
        update(state: SceneState): void;
      })
    | null
  >;
  readonly hud: RefObject<{ setVisible(visible: boolean): void } | null>;
  readonly scene: RefObject<SceneState>;
  readonly character: DeveloperHost["character"];
  /** Which vessel the renderer has built. */
  readonly builtKey: RefObject<string | undefined>;
  readonly showStore: (store: SharedWorldStore | undefined) => void;
  readonly tryScene?: (scene: Scene, onDone: () => void) => void;
  readonly tools: NonNullable<DeveloperHost["tools"]>;
  readonly refresh: () => void;
  readonly notice: (message: string) => void;
}

const callsOf = (c: DbConnection): DeveloperCalls => ({
  startFireHere: () => c.reducers.startFireHere({}),
  visitor: (visitor) => c.reducers.developerVisitor({ visitor }),
  enter: () => c.reducers.enterDeveloper({}),
  leave: () => c.reducers.leaveDeveloper({}),
  look: (args) => c.procedures.developerLook(args),
  search: (args) => c.procedures.developerSearch(args),
  vessel: (args) => c.procedures.developerVessel(args),
  inspect: (args) => c.procedures.developerInspect(args),
  plan: (args) => c.procedures.developerPlan(args),
  change: (args) => c.reducers.developerChange(args),
  history: () => c.procedures.developerHistory({}),
  designs: () => c.procedures.developerDesigns({}),
  shops: () => c.procedures.developerShops({}),
  economy: () => c.procedures.developerEconomy({}),
  definitionKinds: () => c.procedures.developerDefinitionKinds({}),
  definitions: (args) => c.procedures.developerDefinitions(args),
  definition: (args) => c.procedures.developerDefinition(args),
  saveDefinition: (args) => c.reducers.saveDefinitionDraft(args),
  discardDefinition: (args) => c.reducers.discardDefinitionDraft(args),
  publishDefinition: (args) => c.reducers.publishDefinition(args),
  retireDefinition: (args) => c.reducers.retireDefinition(args),
  draftList: (args) => c.procedures.developerDraftList(args),
  draft: (args) => c.procedures.developerDraft(args),
  draftChange: (args) => c.reducers.developerDraftChange(args),
});

export function useDeveloperMode(door: DeveloperDoor) {
  const now = useRef(door);
  now.current = door;
  const [rights, setRights] = useState<readonly string[]>([]);
  const held = useRef(rights);
  held.current = rights;
  const mode = useRef<DeveloperMode | undefined>(undefined);
  const opening = useRef(false);
  const [active, setActive] = useState(false);
  const allowed = rights.length > 0 && door.entered;

  const { current, ready } = door;
  useEffect(() => {
    if (!current || !ready) return;
    let old = false;
    current.procedures.developerRights({}).then(
      (answer) => {
        if (old) return;
        setRights(answer);
        if (!answer.length) mode.current?.close();
        else mode.current?.reconnected();
      },
      () => {
        // A server without developer mode answers nobody.
        if (!old) setRights([]);
      },
    );
    return () => {
      old = true;
    };
  }, [current, ready]);

  // A new connection selects its own rows; the tool's stay on the picture while it is open.
  useEffect(() => {
    if (active && mode.current) now.current.showStore(mode.current.store);
  }, [active, current]);
  const draw = useCallback(() => {
    const { renderer, scene } = now.current;
    renderer.current?.update(
      mode.current ? mode.current.scene(scene.current) : scene.current,
    );
  }, []);
  const open = useCallback(async () => {
    const at = now.current;
    if (opening.current || mode.current || !at.canvas.current) return;
    opening.current = true;
    try {
      const { openDeveloperMode } = await import("./mode");
      const { renderer, canvas, connection } = now.current;
      if (!renderer.current || !canvas.current || !connection.current) return;
      mode.current = openDeveloperMode({
        calls: () =>
          connection.current?.isActive
            ? callsOf(connection.current)
            : undefined,
        rights: () => held.current,
        renderer: () => renderer.current ?? undefined,
        covered: canvas.current,
        game: () => now.current.scene.current,
        character: () => now.current.character(),
        built: () => {
          const key = mode.current?.vessel()?.key;
          return !key || now.current.builtKey.current === key;
        },
        changed: (what) => {
          if (what === "place") now.current.refresh();
          draw();
        },
        showStore: (store) => now.current.showStore(store),
        hudVisible: (visible) => now.current.hud.current?.setVisible(visible),
        tryScene: now.current.tryScene
          ? (scene, onDone) => now.current.tryScene?.(scene, onDone)
          : undefined,
        traces: () => {
          const table = connection.current?.db.adminRuleTraces;
          return table ? [...table.iter()] : [];
        },
        syncStationPlans: (stations, onLoaded) => {
          void syncVisibleStationPlans(connection.current, stations, onLoaded);
        },
        tools: () => now.current.tools(),
        closed: (why) => {
          mode.current = undefined;
          const { hud, showStore, refresh, notice } = now.current;
          hud.current?.setVisible(true);
          showStore(undefined);
          setActive(false);
          draw();
          refresh();
          if (why) notice(why);
        },
      });
      now.current.hud.current?.setVisible(false);
      setActive(true);
    } catch (error) {
      now.current.notice(
        `Developer mode could not be opened. ${error instanceof Error ? error.message : ""}`,
      );
    } finally {
      opening.current = false;
    }
  }, [draw]);
  useEffect(() => {
    if (!allowed) return;
    const key = (event: KeyboardEvent) => {
      if (event.code !== "F8" || event.repeat || mode.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void open();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [allowed, open]);
  useEffect(() => () => mode.current?.close(), []);
  return useMemo(
    () => ({
      allowed,
      active,
      open,
      menu: allowed ? [{ id: "developer", label: "Developer mode" }] : [],
      /** What the renderer draws in place of the game's own view. */
      scene: (game: SceneState) => mode.current?.scene(game) ?? game,
      rocks: () => mode.current?.rocks(),
      vessel: () => mode.current?.vessel(),
      isOpen: () => !!mode.current,
      onBench: () => mode.current?.onBench() ?? false,
      tryingScene: () => mode.current?.tryingScene() ?? false,
      builtVesselId: () => mode.current?.builtVesselId(),
    }),
    [active, allowed, open],
  );
}
