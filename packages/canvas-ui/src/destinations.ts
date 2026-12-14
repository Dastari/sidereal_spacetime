/** Pagination keeps every destination reachable without drawing controls below the viewport. */
export function destinationPagination(
  count: number,
  height: number,
  top: number,
  requestedPage: number,
) {
  // On short displays the expanded list replaces the bearing and observation
  // control. Selecting a destination restores them in the same panel.
  const compact = height - top < 245;
  const listTop = compact ? 49 : 151;
  top = Math.min(top, height - listTop - 80);
  const rows = Math.max(
    1,
    Math.min(5, Math.floor((height - top - listTop - 46) / 34)),
  );
  const pages = Math.max(1, Math.ceil(count / rows));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  return {
    top,
    rows,
    pages,
    page,
    start: page * rows,
    end: Math.min(count, (page + 1) * rows),
    compact,
    listTop,
    panelHeight: listTop + 46 + rows * 34,
  };
}
