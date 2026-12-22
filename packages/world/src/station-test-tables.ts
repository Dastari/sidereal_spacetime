/** In-memory tables with the SpacetimeDB accessor shape, for the station tests. Unique columns are
 * checked like the primary key. */
export function mockTable(
  primary: string,
  indexes: Record<string, string> = {},
  unique: string[] = [],
) {
  const rows: any[] = [];
  const same = (a: any, b: any) => a === b || !!a?.isEqual?.(b);
  const table: any = {
    rows,
    iter: () => [...rows].values(),
    count: () => BigInt(rows.length),
    insert(row: any) {
      for (const key of [primary, ...unique])
        if (rows.some((other) => same(other[key], row[key])))
          throw Error(`duplicate ${key}`);
      rows.push(row);
      return row;
    },
  };
  table[primary] = {
    find: (value: any) => rows.find((row) => same(row[primary], value)),
    update(row: any) {
      const at = rows.findIndex((other) => same(other[primary], row[primary]));
      if (at < 0) throw Error(`missing ${primary}`);
      rows[at] = row;
    },
    delete(value: any) {
      const at = rows.findIndex((row) => same(row[primary], value));
      if (at >= 0) rows.splice(at, 1);
    },
  };
  for (const [name, column] of Object.entries(indexes))
    table[name] = {
      filter: (value: any) => rows.filter((row) => same(row[column], value)),
    };
  return table;
}
