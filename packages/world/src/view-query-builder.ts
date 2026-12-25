/**
 * The SDK builds a query object over every table of the module anew for each run of a view (`ctx.from`,
 * SpacetimeDB 2.19). With some 330 tables that was half of the time of all views, and views run for
 * every player at every step (#616). No view here asks through it.
 *
 * So the list of tables it is built from becomes empty at the first run of a view. The SDK has read that
 * list for `ctx.db` by then, and the module description was made at the start. Whoever wants to use
 * `ctx.from` some day must take this out.
 */
type SchemaType = { tables: object };
let schema: SchemaType | undefined;
/** Called once with the schema of the module. Returns its tables, for our own use. */
export function tablesWithoutQueryBuilder<T extends SchemaType>(
  schemaType: T,
): T["tables"] {
  schema = schemaType;
  return schemaType.tables;
}
/** Called by every view. The test tools of the SDK, in Node, read the list for each database they make. */
export function leaveOutQueryBuilder(onHost = !("process" in globalThis)) {
  if (!schema || !onHost) return;
  schema.tables = {};
  schema = undefined;
}
