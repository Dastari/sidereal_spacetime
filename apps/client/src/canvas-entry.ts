import React from "react";
import { createRoot } from "react-dom/client";
import type { User } from "oidc-client-ts";
import { equipmentAppearance } from "./inventory";
import type { GamePresentation } from "./App";
import { authManager, authOrigin, gameAuthentication } from "./auth";
import {
  refreshGameToken,
  restoreGameSession,
  usableGameSession,
} from "./auth-session";
import {
  createCanvasEntryUI,
  type EntryState,
  type EntryPortrait,
} from "@sidereal/canvas-ui/entry";
import type { createCharacterPreview } from "@sidereal/render/character-preview";
/** The only React root owns nonvisual world/SDK lifecycles. It renders no player controls. */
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
  const root = createRoot(lifecycleHost);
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
  let preview: ReturnType<typeof createCharacterPreview> | undefined,
    previewKey = "",
    previewGeneration = 0;
  let previewLoading = false,
    previewFailed = false;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const disposePreview = () => {
    clearTimeout(previewTimer);
    previewTimer = undefined;
    previewFailed = false;
    previewGeneration++;
    preview?.dispose();
    preview = undefined;
    previewLoading = false;
    previewKey = "";
  };
  const failPreview = () => {
    clearTimeout(previewTimer);
    previewTimer = undefined;
    previewGeneration++;
    previewFailed = true;
    preview?.dispose();
    preview = undefined;
    previewLoading = false;
    ui.invalidate();
  };
  const watchPreview = () => {
    if (previewTimer !== undefined || previewFailed) return;
    const generation = previewGeneration;
    previewTimer = setTimeout(() => {
      if (disposed || generation !== previewGeneration) return;
      previewTimer = undefined;
      // The last draw can become ready without requesting another paint.
      if (preview?.presentationStatus !== "ready") failPreview();
    }, 30000);
  };
  function updatePreview(): void {
    if (state.kind !== "character") {
      if (preview || previewLoading) disposePreview();
      return;
    }
    const key = state.character?.id ?? "draft";
    if (key !== previewKey) {
      disposePreview();
      previewKey = key;
      previewLoading = true;
      const generation = previewGeneration;
      watchPreview();
      import("@sidereal/render/character-preview")
        .then((module) => {
          if (
            disposed ||
            generation !== previewGeneration ||
            state.kind !== "character" ||
            (state.character?.id ?? "draft") !== previewKey
          )
            return;
          // Equipment can change while the lazy renderer import is in flight.
          const appearance =
            state.character?.appearance ??
            equipmentAppearance([], ui.getDraft()).crewAppearance;
          preview = module.createCharacterPreview({
            onInvalidate: () => ui.invalidate(),
          });
          preview.setAppearance(appearance.outfit ?? "engineer", appearance);
          previewLoading = false;
          ui.invalidate();
          return preview.ready.then(() => {
            if (!disposed && generation === previewGeneration) ui.invalidate();
          });
        })
        .catch(() => {
          if (!disposed && generation === previewGeneration) failPreview();
        });
    } else if (preview) {
      try {
        const wasReady = preview.presentationStatus === "ready";
        const appearance =
          state.character?.appearance ??
          equipmentAppearance([], ui.getDraft()).crewAppearance;
        preview.setAppearance(appearance.outfit ?? "engineer", appearance);
        if (wasReady && preview.presentationStatus !== "ready") {
          clearTimeout(previewTimer);
          previewTimer = undefined;
          watchPreview();
        }
      } catch {
        failPreview();
      }
    }
  }
  const update = () => {
    if (disposed) return;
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
      entry.inert = false;
      game.inert = true;
      disposePreview();
    } else if (presentation) {
      const wasHidden = entry.hidden;
      state = presentation.state;
      entry.hidden = state.kind === "world";
      entry.inert = entry.hidden;
      game.inert = !entry.hidden;
      updatePreview();
      if (wasHidden && entry.hidden) return;
    } else {
      state = {
        kind: "loading",
        stage: "connecting",
        shipName: "",
        error: "",
        awaitingShip: false,
      };
      entry.hidden = false;
      entry.inert = false;
      game.inert = true;
    }
    ui.invalidate();
  };
  const invalidateEntry = () => ui.invalidate();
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
      void import("./App")
        .then(({ default: App }) => {
          if (disposed || !running || gen !== appGeneration) return;
          root.render(
            React.createElement(App, {
              canvasElement: game,
              onPresentation: receive,
              onCanvasInvalidate: invalidateEntry,
              auth,
              accountName,
              onSignOut: () => void signOut(),
            }),
          );
        })
        .catch(() => {
          if (disposed || !running || gen !== appGeneration) return;
          state = {
            kind: "loading",
            stage: "connecting",
            shipName: "",
            error:
              "The game client could not load. Check your connection and retry.",
            awaitingShip: false,
          };
          ui.invalidate();
        });
    } else if (running) {
      running = false;
      appGeneration++;
      presentation = undefined;
      root.render(null);
    }
    update();
  };
  const signIn = async () => {
    if (signInPending || !ready) return;
    signInPending = true;
    error = "";
    update();
    try {
      if (location.origin !== authOrigin) {
        location.assign(authOrigin + location.search);
        return;
      }
      await authManager().signinRedirect({
        state: { returnQuery: location.search },
      });
    } catch {
      if (!disposed) {
        signInPending = false;
        error = "Unable to reach sign-in. Check your connection and try again.";
        update();
      }
    }
  };
  const signOut = async () => {
    if (disposed) return;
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
  const ui = createCanvasEntryUI(
    entry,
    () => state,
    {
      account: () => presentation?.account(),
      readService: () =>
        state.kind === "loading" && review ? review : presentation?.service(),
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
      enter: () => {
        if (state.kind === "character" && state.character && !state.pending)
          presentation?.enter();
      },
      create: (name, draft) => {
        if (state.kind === "character" && !state.character && !state.pending)
          void presentation?.create(name, draft);
      },
      previewDraft: updatePreview,
      retry: () => location.reload(),
      retryPreview: () => {
        disposePreview();
        updatePreview();
        ui.invalidate();
      },
    },
    () => {
      if (preview?.presentationStatus === "ready") {
        clearTimeout(previewTimer);
        previewTimer = undefined;
      } else if (preview && preview.presentationStatus !== "error")
        watchPreview();
      return {
        view: preview as EntryPortrait | undefined,
        failed: previewFailed,
      };
    },
  );
  const manager = location.origin === authOrigin ? authManager() : undefined;
  const loaded = (next: User) => {
    if (disposed) return;
    user = usableGameSession(next) ? next : null;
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
      }
    }
  })();
  return {
    snapshot: () => ui.snapshot(),
    dispose() {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      disposePreview();
      root.unmount();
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
