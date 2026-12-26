from pathlib import Path
sdk=Path("node_modules/spacetimedb/dist/server/index.mjs")
s=sdk.read_text()
assert '  return freeze(tableView);' in s
s=s.replace('  const tableView = Object.assign(\n    /* @__PURE__ */ Object.create(null),\n    tableMethods', '''  function observedMethods(methods) {
    for (const [op,fn] of Object.entries(methods)) {
       if (typeof fn==="function") methods[op]=function(...args){
         globalThis.__diagVisit?.(table2.sourceName,op);
         return fn(...args);
       }
    }
    return methods;
  }
  const tableView = Object.assign(
    /* @__PURE__ */ Object.create(null),
    observedMethods(tableMethods)''')
if 'function observedMethods(' in s:
    s=s.replace('    if (Object.hasOwn(tableView, accessorName)) {','    observedMethods(index);\n    if (Object.hasOwn(tableView, accessorName)) {')
    sdk.write_text(s)
    print("Trace enabled")
