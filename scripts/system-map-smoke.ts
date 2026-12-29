import type { DbConnection } from "../packages/net/src/generated";
export async function systemMapDenialSmoke(c: DbConnection) {
  for (const table of [
    "system_map_definition",
    "system_map_edit",
    "system_zone",
    "ship_zone_state",
  ]) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(Error(`Private subscription did not reject: ${table}`)),
        5000,
      );
      c
        .subscriptionBuilder()
        .onError(() => {
          clearTimeout(timer);
          resolve();
        })
        .onApplied(() => {
          clearTimeout(timer);
          reject(Error(`Private table was exposed: ${table}`));
        })
        .subscribe(`SELECT * FROM ${table}`);
    });
  }
  return { privateZonesDenied: true };
}
