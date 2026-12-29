/** The designs, or the sheets that lay them side by side. */
export {};
await (new URLSearchParams(location.search).has("sheet")
  ? import("./sheets")
  : import("./designs"));
