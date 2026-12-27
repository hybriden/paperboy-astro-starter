/** How much has to be typed before the search starts by itself. The button searches for anything. */
export const LIVE_MIN = 3;

export const normalizeQuery = (typed: string): string => typed.replace(/\s+/g, " ").trim();

/** What to search for while typing, or "" for nothing yet. Runs in the browser. */
export function liveQuery(typed: string): string {
  const query = normalizeQuery(typed);
  return [...query].length >= LIVE_MIN ? query : "";
}
