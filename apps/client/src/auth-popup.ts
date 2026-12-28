import type {
  INavigator,
  PopupWindowParams,
  UserManager,
} from "oidc-client-ts";

const marker = "sidereal.signin.popup";
const callbackPath = "/auth/callback";
class Blocked extends Error {}
class Closed extends Error {}

/** Only the window we opened gets this marker. A normal redirect can itself
 * have an opener (for instance a link from another tab). */
export function finishSignInPopup(
  onDetached?: (message: string) => void,
): boolean {
  if (location.pathname !== callbackPath) return false;
  const state = sessionStorage.getItem(marker);
  if (!state) return false;
  sessionStorage.removeItem(marker);
  const url = location.href;
  history.replaceState({}, "", "/");
  if (window.opener && new URL(url).searchParams.get("state") === state) {
    window.opener.postMessage({ type: marker, url }, location.origin);
    // The opener closes us after accepting the message. Closing here races
    // the parent tab's close detection when a phone resumes it.
  } else {
    window.close();
    if (!window.closed)
      onDetached?.("Close this window and sign in again in the game tab.");
  }
  return true;
}

/** Adapt only the browser window. oidc-client-ts owns request generation,
 * PKCE, state consumption, nonce validation, code exchange and UserLoaded. */
export const gamePopupNavigator: INavigator = {
  async prepare({ popupSignal }: PopupWindowParams) {
    const width = Math.min(520, window.innerWidth);
    const height = Math.min(760, window.innerHeight);
    const left = Math.round(window.screenX + (window.innerWidth - width) / 2);
    const top = Math.round(window.screenY + (window.innerHeight - height) / 2);
    // Synchronous with the canvas press, before discovery or PKCE work.
    const popup = window.open(
      "about:blank",
      "_blank",
      `popup,width=${width},height=${height},left=${left},top=${top},resizable,scrollbars`,
    );
    if (!popup) throw new Blocked();
    const close = () => popup.close();
    return {
      close,
      async navigate({ url, state }) {
        if (!state || popupSignal?.aborted) throw new Closed();
        if (popup.closed) throw new Blocked();
        // about:blank inherits our origin. Set this in the child's private
        // session storage before it visits the provider.
        popup.sessionStorage.setItem(marker, state);
        const sent = performance.now();
        popup.location.replace(url);
        return new Promise((resolve, reject) => {
          const stop = () => {
            clearInterval(poll);
            window.removeEventListener("message", receive);
            popupSignal?.removeEventListener("abort", cancel);
            close();
          };
          const cancel = () => {
            stop();
            reject(new Closed());
          };
          const receive = (event: MessageEvent) => {
            if (
              event.origin !== location.origin ||
              event.source !== popup ||
              event.data?.type !== marker ||
              typeof event.data.url !== "string"
            )
              return;
            let callback: URL;
            try {
              callback = new URL(event.data.url);
            } catch {
              return;
            }
            if (
              callback.origin !== location.origin ||
              callback.pathname !== callbackPath ||
              callback.searchParams.getAll("state").length !== 1 ||
              callback.searchParams.get("state") !== state
            )
              return;
            stop();
            resolve({ url: callback.href });
          };
          window.addEventListener("message", receive);
          popupSignal?.addEventListener("abort", cancel);
          const poll = setInterval(() => {
            if (!popup.closed) return;
            // A severed opener looks like a closed window as soon as the
            // provider loads. Use the ordinary redirect for this attempt.
            stop();
            reject(
              performance.now() - sent <= 2000 ? new Blocked() : new Closed(),
            );
          }, 400);
        });
      },
    };
  },
  async callback() {
    finishSignInPopup();
  },
};

/** Use a fresh request for a blocked window or a same-tab retry. */
export async function signInToGame(
  manager: Pick<UserManager, "signinPopup" | "signinRedirect">,
  signal: AbortSignal,
  sameTab = false,
): Promise<"started" | "cancelled" | "redirected"> {
  const state = { returnQuery: location.search };
  const redirect = async () => {
    await manager.signinRedirect({ nonce: crypto.randomUUID(), state });
    return "redirected" as const;
  };
  if (sameTab) return redirect();
  try {
    await manager.signinPopup({
      nonce: crypto.randomUUID(),
      state,
      popupSignal: signal,
    });
  } catch (error) {
    if (error instanceof Closed || signal.aborted) return "cancelled";
    if (!(error instanceof Blocked)) throw error;
    return redirect();
  }
  return "started";
}
