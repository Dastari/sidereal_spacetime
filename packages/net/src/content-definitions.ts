import { DbConnection, tables } from "./generated";
import type {
  ConnectionStatus,
  ConnectionStatusOptions,
  GameAuthentication,
} from "./connection-session";
import {
  createConnectionResources,
  subscriptionErrorMessage,
} from "./connection-resources";
import { buildReconnectingConnection, isDevelopmentToken } from "./reconnect";

/**
 * Studio Definitions workspace (roadmap X-1): own grants plus the admin-scoped registry views.
 * The server filters every row by the signed-in account's `definitions:<kind>` grants.
 */
export function connectDefinitions(
  change: () => void,
  status: (
    state: ConnectionStatus,
    error?: string,
    options?: ConnectionStatusOptions,
  ) => void,
  auth?: GameAuthentication,
) {
  if (!auth) throw Error("Sign in to edit content definitions");
  const resources = createConnectionResources();
  const url = new URL(location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const subscribeDefinitions = (connection: DbConnection) => {
    const subscription = connection
      .subscriptionBuilder()
      .onApplied(() => {
        if (!resources.applied(subscription) || !connection.isActive) return;
        status("ready");
        change();
      })
      .onError((e) => status("offline", subscriptionErrorMessage(e)))
      .subscribe([
        tables.ownConstructionGrants,
        tables.adminContentDefinitionHeads,
        tables.adminContentDefinitions,
        tables.adminContentDefinitionUsage,
      ]);
    resources.retain("definitions", subscription);
  };
  const builder = DbConnection.builder()
    .withUri(url.origin)
    .withDatabaseName(import.meta.env.VITE_DATABASE)
    .withToken(auth.token);
  const c = buildReconnectingConnection({
    builder,
    origin: url.origin,
    database: import.meta.env.VITE_DATABASE,
    auth,
    requireProof: !isDevelopmentToken(auth.token),
    onStatus: status,
    onPrepareProofReconnect: () => {
      resources.remove("definitions", true);
    },
    onSessionEstablished: (conn) => subscribeDefinitions(conn),
    onDispose: () => resources.dispose(),
  });
  for (const table of [
    c.db.ownConstructionGrants,
    c.db.adminContentDefinitionHeads,
    c.db.adminContentDefinitions,
    c.db.adminContentDefinitionUsage,
  ]) {
    table.onInsert(change);
    table.onUpdate?.(change);
    table.onDelete(change);
    resources.listen(() => {
      table.removeOnInsert(change);
      table.removeOnUpdate?.(change);
      table.removeOnDelete(change);
    });
  }
  return c;
}
