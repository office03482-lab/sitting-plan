/**
 * Read a paged list endpoint until a short page comes back.
 * The attendance endpoints return at most `pageSize` rows per call (the server caps it at 500),
 * so one call silently dropped everything after the first page.
 */
export async function collectAllPages<T>(
  fetchPage: (skip: number, limit: number) => Promise<T[]>,
  pageSize = 500,
  maxPages = 200,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const batch = await fetchPage(page * pageSize, pageSize);
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}
