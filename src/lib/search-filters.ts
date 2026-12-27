/**
 * The filters on /search, in the order they are shown. Yours to edit.
 *
 * A filter is a word YOUR VISITORS would use, over one or more content types.
 * Not a list of every type: a new type made in the admin should not turn into a
 * button nobody understands. Pages of a type not named here are found under All.
 * Empty the list for a search without filters.
 *
 * They can be chosen before anything is typed, and then list what they hold. All starts with the latest updated pages.
 *
 * `key` is what the address says (?in=articles), so changing it breaks links.
 */
export interface SearchFilter {
  key: string;
  label: string;
  types: string[];
  /** How the list reads before a search: newest first (type by type), or by name (the default). */
  newestFirst?: boolean;
}

export const SEARCH_FILTERS: SearchFilter[] = [
  { key: "articles", label: "Articles", types: ["ArticlePage"], newestFirst: true },
  { key: "people", label: "People", types: ["PersonPage"] },
  { key: "faq", label: "FAQ", types: ["FaqPage"] },
  { key: "pages", label: "Other pages", types: ["SectionPage", "ArticleListPage", "StartPage"] },
];
