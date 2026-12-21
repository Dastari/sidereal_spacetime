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

export function connectSystemMap(
  change: () => void,
  status: (
    state: ConnectionStatus,
    error?: string,
    options?: ConnectionStatusOptions,
  ) => void,
  auth?: GameAuthentication,
) {
  if (!auth) throw Error("Sign in to view the live map");
  const resources = createConnectionResources();
  const url = new URL(location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const subscribeMap = (connection: DbConnection) => {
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
        tables.ownSystemMaps,
        tables.ownMapShips,
      ]);
    resources.retain("system-map", subscription);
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
      resources.remove("system-map", true);
    },
    onSessionEstablished: (conn) => subscribeMap(conn),
    onDispose: () => resources.dispose(),
  });
  for (const table of [
    c.db.ownConstructionGrants,
    c.db.ownSystemMaps,
    c.db.ownMapShips,
  ]) {
    table.onInsert(change);
    table.onUpdate(change);
    table.onDelete(change);
    resources.listen(() => {
      table.removeOnInsert(change);
      table.removeOnUpdate(change);
      table.removeOnDelete(change);
    });
  }
  return c;
}
