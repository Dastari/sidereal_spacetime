export const GAMEPLAY_BUSY =
  "This account is playing elsewhere. Close the other game and try again.";

/** Per page, never in storage. Duplicating a tab can copy even sessionStorage. */
export function gameplayPageKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function admitGameplay(
  connection: {
    isActive: boolean;
    reducers: { claimGameplay(args: { pageKey: string }): Promise<void> };
  },
  pageKey: string,
) {
  for (let attempt = 0; connection.isActive; attempt++) {
    try {
      await connection.reducers.claimGameplay({ pageKey });
      return "ready";
    } catch (error) {
      if (!String(error).includes("Account already playing")) return "failed";
      if (attempt) return "busy";
      // Reload can open a new page before the old socket's close arrives.
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  return "closed";
}
