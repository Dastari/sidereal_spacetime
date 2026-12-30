import { lessMotion } from "@sidereal/canvas-ui/settings";
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import { signInToGame } from "./auth-popup";
import { readReducedFlash } from "./reduced-flash";
import { version } from "../../../package.json";
import type { User } from "oidc-client-ts";
import type { GamePresentation } from "./App";
import type { mountConnectionLost } from "@sidereal/canvas-ui/connection-lost";
import { mountNotice } from "@sidereal/canvas-ui/notice";
import { watchForRelease } from "./new-release";
import { fetchGameFiles } from "./game-files";
import { authManager, authOrigin, gameAuthentication } from "./auth";
import {
  refreshGameToken,
  restoreGameSession,
  usableGameSession,
} from "./auth-session";
import {
  createCanvasEntryUI,
  type EntryState,
  type EntryStage,
} from "@sidereal/canvas-ui/entry";
import { downloads } from "@sidereal/render/asset-downloads";
import { loadProgress } from "@sidereal/render/load-progress";
import { createEntryProgress } from "./entry-progress";
import type { WorkerStageHandle } from "@sidereal/render/character-stage-worker";
/** A 3D load that takes longer than this is reported, with a retry. */
const STAGE_TIMEOUT_MS = 30_000;
const FAILED_STAGE: EntryStage = {
  status: "error",
  characterStatus: () => "error",
  portrait: () => undefined,
};
const deviceStorage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // Blocked in this browser.
  }
};
export function startCanvasClient(parent: HTMLElement) {
  const game = document.createElement("canvas");
  game.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none";
  game.tabIndex = 0;
  game.inert = true;
  parent.appendChild(game);
  const entry = document.createElement("canvas");
  entry.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;display:block;z-index:9000;touch-action:none";
  entry.tabIndex = 0;
  parent.appendChild(entry);
  const lifecycleHost = document.createElement("div");
  lifecycleHost.hidden = true;
  parent.appendChild(lifecycleHost);
  let root: ReturnType<typeof import("./game-root").createGameRoot> | undefined;
  let user: User | null = null,
    ready = false,
    disposed = false,
    signInPending = false;
  // A Vite dev build can also be served behind the public HTTPS proxy.
  // Only local HTTP review sessions may opt into a lab identity.
  const allowDevelopment =
    import.meta.env.DEV &&
    location.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(
      new URL(location.origin).hostname,
    );
  let development =
    allowDevelopment &&
    !!localStorage.getItem("sidereal.lab.token") &&
    !new URLSearchParams(location.search).has("login");
  let error = "",
    running = false;
  let state: EntryState = {
    kind: "sign-in",
    ready,
    pending: false,
    error,
    development: allowDevelopment,
  };
  let presentation: GamePresentation | undefined;
  let stage: WorkerStageHandle | undefined;
  let stageCharacters: typeof import("./character-roster").stageCharacters;
  let stageGeneration = 0,
    stageLoading = false,
    stageFailed = false,
    workerStageFailed = false,
    /** Characters still loading at the deadline count as failed. */
    stalled = false;
  let stageTimer: ReturnType<typeof setTimeout> | undefined;
  const clearStageTimer = () => {
    clearTimeout(stageTimer);
    stageTimer = undefined;
  };
  // While the beam plays the presentation can change many times. Keep a
  // single timer tied to the confirmed character and cancel on a new choice.
  let transit:
    | {
        choice: EntryState & { kind: "character" };
        timer?: ReturnType<typeof setTimeout>;
      }
    | undefined;
  const cancelTransit = (reverse = false) => {
    if (!transit) return;
    clearTimeout(transit.timer);
    transit = undefined;
    stage?.cancelDeparture(reverse);
  };
  const disposeStage = () => {
    cancelTransit();
    clearStageTimer();
    stageGeneration++;
    stage?.dispose(state.kind === "world" ? presentation?.moving : undefined);
    stage = undefined;
    stageLoading = stageFailed = stalled = false;
  };
  const failStage = () => {
    // A failed preview must never leave the game waiting on a cancelled timer.
    if (transit?.timer !== undefined) presentation?.departed?.();
    disposeStage();
    stageFailed = true;
    ui.invalidate();
  };
  const isStageLoading = () =>
    stageLoading ||
    (!!stage &&
      (stage.status === "loading" ||
        ui.cast().some(({ id }) => stage!.characterStatus(id) === "loading")));
  const watchStage = () => {
    if (!isStageLoading()) {
      stalled = false;
      return clearStageTimer();
    }
    if (stageTimer !== undefined || stalled) return;
    stageTimer = setTimeout(() => {
      stageTimer = undefined;
      if (disposed || !isStageLoading()) return;
      if (stage?.status !== "ready") return failStage();
      stalled = true;
      ui.invalidate();
    }, STAGE_TIMEOUT_MS);
  };
  const showCharacters = () => {
    if (!stage) return;
    try {
      stage.setCharacters(stageCharacters(ui.cast()));
      watchStage();
    } catch {
      failStage();
    }
  };
  /** Keep the roster ready for Back, but never leave a frozen figure on the load screen. */
  function updateStage(): void {
    if (
      !running ||
      state.kind === "sign-in" ||
      state.kind === "waiting" ||
      state.kind === "world" ||
      (state.kind === "loading" && state.destination)
    )
      return disposeStage();
    if (state.kind === "loading") {
      if (stageLoading) return disposeStage();
      if (stage) {
        clearStageTimer();
        stage.canvas.style.visibility = "hidden";
        stage.stop();
      }
      return;
    }
    if (stage) {
      if (stage.canvas.style.visibility === "hidden") {
        stage.canvas.style.visibility = "";
        stage.start();
      }
      return showCharacters();
    }
    if (stageLoading || stageFailed) return;
    stageLoading = true;
    const generation = ++stageGeneration;
    const current = () => !disposed && generation === stageGeneration;
    watchStage();
    const useWorker =
      !workerStageFailed &&
      typeof Worker === "function" &&
      typeof HTMLCanvasElement !== "undefined" &&
      typeof HTMLCanvasElement.prototype.transferControlToOffscreen ===
        "function";
    Promise.all([
      useWorker
        ? import("@sidereal/render/character-stage-worker").then((m) => ({
            create: m.createWorkerCharacterStage,
          }))
        : import("@sidereal/render/character-stage").then((m) => ({
            create: m.createCharacterStage,
          })),
      import("./character-roster"),
    ])
      .then(([{ create }, roster]) => {
        if (!current()) return;
        stageCharacters = roster.stageCharacters;
        stageLoading = false;
        stage = create({
          layout: ui.layout,
          measure: deviceStorage(),
          onInvalidate: invalidateEntry,
          reducedMotion: lessMotion,
          ...(useWorker
            ? {
                onWorkerFailure: () => {
                  if (!current() || workerStageFailed) return;
                  workerStageFailed = true;
                  disposeStage();
                  updateStage();
                },
              }
            : {}),
        });
        stage.canvas.style.cssText =
          "position:fixed;inset:0;width:100%;height:100%;display:block;z-index:8999;pointer-events:none";
        parent.insertBefore(stage.canvas, entry);
        showCharacters();
        stage?.start();
        ui.invalidate();
      })
      .catch(() => {
        if (!current()) return;
        if (useWorker && !workerStageFailed) {
          workerStageFailed = true;
          stageLoading = false;
          updateStage();
          return;
        }
        failStage();
      });
  }
  const viewStage = (): EntryStage | undefined => {
    if (stageFailed) return FAILED_STAGE;
    if (!stage) return undefined;
    watchStage();
    if (!stalled) return stage;
    const view = stage;
    return {
      status: view.status,
      portrait: view.portrait,
      characterStatus: (id) =>
        view.characterStatus(id) === "ready" ? "ready" : "error",
    };
  };
  const stopped = () => state.kind === "loading" && !!state.error;
  const update = () => {
    if (disposed) return;
    const before: EntryState["kind"] = state.kind,
      wasStopped = stopped();
    if (transit) {
      const next = presentation?.state;
      if (next?.kind === "world") presentation?.arrive?.();
      else if (
        !next ||
        next.kind === "waiting" ||
        next.kind === "sign-in" ||
        (next.kind === "loading" &&
          (next.error || next.reconnecting || next.destination)) ||
        (next.kind === "character" &&
          (next.activeId !== transit.choice.activeId ||
            next.busy ||
            before === "loading"))
      ) {
        const interrupted = transit.timer !== undefined;
        cancelTransit(true);
        if (interrupted || next?.kind === "character")
          presentation?.cancel?.(
            next?.kind === "loading" ? next.error : undefined,
          );
      }
    }
    show();
    showOutage();
    if (state.kind === "loading" && before !== "loading") {
      if (state.destination) loadProgress.begin("place");
      progress.restart(!!state.destination);
    }
    if (!wasStopped && stopped()) void release.recoverLoad(stopped);
    if (state.kind === "world" && before !== "world") {
      progress.finish();
      release.enteredWorld();
    }
  };
  let lost: ReturnType<typeof mountConnectionLost> | undefined;
  /** Over the world and its windows while the connection is gone. */
  const showOutage = () => {
    const outage = state.kind === "world" && !!presentation?.outage;
    if (outage === !!lost) return;
    release.outage(outage);
    if (outage)
      lost = root?.mountConnectionLost({
        read: () => ({
          update: release.newer,
          stopped: presentation?.outage === "stopped",
        }),
        reload: () => location.reload(),
      });
    else {
      lost?.dispose();
      lost = undefined;
    }
  };
  const show = () => {
    const authenticated = ready && (development || !!user);
    if (!authenticated) {
      state = {
        kind: "sign-in",
        ready,
        pending: signInPending,
        error,
        development: allowDevelopment,
      };
      entry.hidden = false;
      entry.style.visibility = "";
      entry.inert = false;
      game.inert = true;
      disposeStage();
    } else if (presentation) {
      const wasHidden = entry.hidden;
      const crossing = state.kind === "loading" && state.destination;
      state = presentation.state;
      // Keep the camera on the pads while the game reports loading.
      if (transit?.timer !== undefined)
        state = { ...transit.choice, busy: "enter", error: "" };
      entry.hidden = state.kind === "world";
      entry.inert = entry.hidden;
      // Its own style keeps `hidden` from taking it away: without this the last picture of the
      // loading page stayed over the game until one more frame was painted.
      entry.style.visibility = entry.hidden ? "hidden" : "";
      game.inert = !entry.hidden || !!presentation.outage;
      if (crossing && !game.inert) game.focus();
      updateStage();
      if (wasHidden && entry.hidden) return;
    } else {
      state = {
        kind: "loading",
        error: "",
      };
      entry.hidden = false;
      entry.style.visibility = "";
      entry.inert = false;
      game.inert = true;
      updateStage();
    }
    ui.invalidate();
  };
  const invalidateEntry = () => ui.invalidate();
  loadProgress.begin("program");
  const progress = createEntryProgress({
    load: loadProgress,
    downloads: () => downloads.state(),
    offline: () => navigator.onLine === false,
    store: deviceStorage(),
  });
  const receive = (next: GamePresentation) => {
    if (disposed || !running) return;
    presentation = next;
    update();
  };
  const lifetime = new AbortController();
  const orbital = new URLSearchParams(location.search).get("orbital");
  let chooseKit =
    import.meta.env.DEV && (orbital === "1" || orbital === "manage");
  let review:
    ReturnType<typeof import("./orbital-review").orbitalReview> | undefined;
  let loadingReview = false;
  let appGeneration = 0;
  const start = () => {
    if (disposed) return;
    if (ready && (development || user)) {
      if (chooseKit) {
        update();
        if (!loadingReview && !review) {
          loadingReview = true;
          void import("./orbital-review")
            .then(({ orbitalReview }) => {
              if (disposed) return;
              loadingReview = false;
              review = orbitalReview(
                entry,
                game,
                lifetime.signal,
                invalidateEntry,
                () => {
                  chooseKit = false;
                  review = undefined;
                  start();
                },
                orbital === "manage",
              );
              invalidateEntry();
            })
            .catch(() => {
              chooseKit = false;
              start();
            });
        }
        return;
      }
      running = true;
      const gen = ++appGeneration;
      const auth = user
        ? {
            ...gameAuthentication(user),
            refreshToken: manager
              ? (currentToken?: string) =>
                  refreshGameToken(manager, currentToken)
              : undefined,
            onAuthExpired: (reason: string) => {
              if (disposed || !user) return;
              user = null;
              error = reason || "Your session expired. Sign in to continue.";
              start();
            },
          }
        : undefined;
      const accountName = user
        ? (user.profile.preferred_username ?? user.profile.name ?? "Player")
        : "Development character";
      void import("./game-root")
        .then(({ createGameRoot }) => {
          if (disposed || !running || gen !== appGeneration) return;
          root ??= createGameRoot(lifecycleHost);
          root.show({
            canvasElement: game,
            onPresentation: receive,
            onCanvasInvalidate: invalidateEntry,
            auth,
            accountName,
            onSignOut: () => void signOut(),
          });
        })
        .catch(() => {
          if (disposed || !running || gen !== appGeneration) return;
          state = {
            kind: "loading",
            error:
              "The game itself did not arrive. Check your connection and try again.",
          };
          ui.invalidate();
          void release.recoverLoad(stopped);
        });
    } else if (running) {
      running = false;
      appGeneration++;
      presentation = undefined;
      root?.clear();
    }
    update();
  };
  let sameTab = false;
  const retryInTab = () => {
    if (disposed) return;
    signInPending = false;
    sameTab = true;
    error = "Sign-in did not finish. Sign in again to continue in this tab.";
    update();
    entry.focus();
  };
  const signIn = async () => {
    if (disposed || signInPending || !ready || state.kind !== "sign-in") return;
    signInPending = true;
    error = "";
    update();
    try {
      if (location.origin !== authOrigin) {
        location.assign(authOrigin + location.search);
        return;
      }
      const result = await signInToGame(
        authManager(),
        lifetime.signal,
        sameTab,
      );
      // UserLoaded runs before signinPopup resolves. Even a completed callback
      // may have returned an expired or otherwise unusable session.
      if (result !== "redirected" && !user) retryInTab();
    } catch {
      retryInTab();
    }
  };
  const signOut = async () => {
    if (disposed) return;
    // Give the server a chance to release this seat before the provider redirects.
    // A lost socket must not block signing out locally.
    if (presentation?.leaveGame && state.kind !== "waiting")
      await Promise.race([
        presentation.leaveGame().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 2000)),
      ]);
    if (development) {
      development = false;
      start();
      return;
    }
    try {
      await authManager().signoutRedirect();
    } catch {
      await authManager().removeUser();
      if (disposed) return;
      user = null;
      error = "Signed out here. The account provider could not be reached.";
      start();
    }
  };
  /** The settings, opened on one of the pages before the game. They know every key and every step of
   * the picture, so they come only when somebody asks for them. */
  let settings:
    { page: EntryState["kind"]; view: CanvasServiceView } | undefined;
  const openSettings = () => {
    const page = state.kind;
    void import("./entry-settings").then(
      ({ openEntrySettings }) => {
        if (disposed || state.kind !== page) return;
        settings = {
          page,
          view: openEntrySettings({
            close() {
              settings = undefined;
              invalidateEntry();
            },
            invalidate: invalidateEntry,
            live: () => presentation?.graphics(),
            account:
              state.kind === "character"
                ? {
                    name: state.accountName,
                    signOut: () => void signOut(),
                  }
                : {},
          }),
        };
        invalidateEntry();
      },
      () => {
        // The file did not arrive: the sign stays, so it can be pressed again.
      },
    );
  };
  const ui = createCanvasEntryUI(
    entry,
    () => state,
    {
      version,
      account: () => presentation?.account(),
      readService: () =>
        settings?.page === state.kind
          ? settings.view
          : state.kind === "loading" && review
            ? review
            : presentation?.service(),
      settings: openSettings,
      signIn: () => void signIn(),
      signOut: () => void signOut(),
      development: () => {
        if (
          !allowDevelopment ||
          disposed ||
          !ready ||
          signInPending ||
          state.kind !== "sign-in"
        )
          return;
        development = true;
        start();
      },
      progress: progress.read,
      // Read the state again: a press can arrive after the screen changed.
      enter: () => {
        if (
          state.kind !== "character" ||
          !state.activeId ||
          state.busy ||
          transit
        )
          return;
        const id = state.activeId;
        const delay = readReducedFlash() ? 0 : (stage?.depart(id) ?? 0);
        if (!delay) return presentation?.enter();
        transit = {
          choice: state,
          timer: setTimeout(() => {
            if (disposed || !transit) return;
            transit.timer = undefined;
            presentation?.departed?.();
            update();
          }, delay),
        };
        // When the stage runs on its own OffscreenCanvas worker thread, start
        // world building right away (holdWorld = false) so press->open pays no
        // beam delay while the worker draws the beam smoothly. On main-thread
        // fallback, hold world building until the beam completes.
        if (stage?.offscreen) presentation?.enter(true, false);
        else presentation?.enter(true);
        update();
      },
      cancel: () => {
        if (state.kind === "loading" || transit) {
          cancelTransit(true);
          presentation?.cancel();
        }
      },
      select: async (id) =>
        state.kind === "character" &&
        (!state.busy || state.busy === "select") &&
        !!(await presentation?.select(id)),
      create: async (name, look, choice) =>
        state.kind === "character" &&
        !state.busy &&
        !!(await presentation?.create(name, look, choice)),
      customize: async (look) =>
        state.kind === "character" &&
        !!state.activeId &&
        !state.busy &&
        !!(await presentation?.customize(look)),
      // The interface reports this while it paints.
      stageChanged: () => queueMicrotask(updateStage),
      retry: () => location.reload(),
      retryPreview: () => {
        if (!stage || stalled) {
          disposeStage();
          updateStage();
        } else
          for (const { id } of ui.cast())
            if (stage.characterStatus(id) === "error") stage.retry(id);
        ui.invalidate();
      },
    },
    viewStage,
  );
  const manager = location.origin === authOrigin ? authManager() : undefined;
  const loaded = (next: User) => {
    if (disposed) return;
    user = usableGameSession(next) ? next : null;
    if (user) sameTab = false;
    error = user ? "" : "Your session expired. Sign in to continue.";
    signInPending = false;
    start();
  };
  const expired = () => {
    if (disposed) return;
    user = null;
    error = "Your session expired. Sign in to continue.";
    start();
  };
  manager?.events.addUserLoaded(loaded);
  manager?.events.addUserUnloaded(expired);
  manager?.events.addAccessTokenExpired(expired);
  manager?.events.addSilentRenewError(expired);
  manager?.events.addUserSignedOut?.(expired);
  void (async () => {
    try {
      if (manager) {
        const next = await restoreGameSession(
          location.pathname,
          manager,
          (path) => history.replaceState({}, "", path),
        );
        if (!disposed && usableGameSession(next)) user = next;
      }
    } catch {
      if (!disposed) error = "Sign-in could not complete. Please try again.";
    } finally {
      if (!disposed) {
        ready = true;
        start();
        if (!running) fetchGameFiles(lifetime.signal);
      }
    }
  })();
  const release = watchForRelease({
    busy: () =>
      state.kind === "world"
        ? !presentation || presentation.busy()
        : state.kind === "loading" ||
          signInPending ||
          (state.kind === "character" && !!state.busy),
    show: (later, interrupted) =>
      mountNotice({
        title: interrupted ? "The game was updated" : "New version ready",
        text: interrupted
          ? "Load the page again to play the new version. You stay where you are."
          : "Reload to play it. You stay where you are.",
        icon: "rotate",
        actions: [
          {
            id: "reload",
            label: interrupted ? "Load again" : "Reload",
            action: () => location.reload(),
            variant: "primary",
          },
        ],
        dismiss: later,
      }),
  });
  return {
    snapshot: () => ui.snapshot(),
    dispose() {
      if (disposed) return;
      release.dispose();
      lost?.dispose();
      disposeStage();
      disposed = true;
      lifetime.abort();
      root?.dispose();
      ui.dispose();
      manager?.events.removeUserLoaded(loaded);
      manager?.events.removeUserUnloaded(expired);
      manager?.events.removeAccessTokenExpired(expired);
      manager?.events.removeSilentRenewError(expired);
      manager?.events.removeUserSignedOut?.(expired);
      game.remove();
      entry.remove();
      lifecycleHost.remove();
    },
  };
}
