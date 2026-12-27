import { isRichTextDoc } from "@paperboycms/client";
import type { Data } from "./values";

/**
 * Why a page matched: which words to highlight, and the sentence to show.
 *
 * The CMS decides WHAT matches, with real stemming. This only explains it, so the
 * rule here is a simple one, and a match it cannot see falls back to the page's
 * own summary.
 */
export interface Segment {
  text: string;
  hit: boolean;
}

const WORD = /[\p{L}\p{N}]+/gu;
const EXCERPT = 180;

/** The searched words, lower case. A `-word` is excluded from the search, so it is not one. */
export const searchWords = (query: string): string[] =>
  query
    .split(/\s+/)
    .filter((part) => !part.startsWith("-"))
    .flatMap((part) => part.toLowerCase().match(WORD) ?? []);

/** The last word may be half typed, so any ending goes. The others only differ by inflection. */
function fitsWord(token: string, word: string, isLast: boolean): boolean {
  if (token === word) return true;
  if (token.startsWith(word)) return isLast || (word.length >= 3 && token.length - word.length <= 3);
  return token.length >= 4 && word.startsWith(token) && word.length - token.length <= 3;
}

const fits = (token: string, words: string[]): boolean =>
  words.some((word, i) => fitsWord(token.toLowerCase(), word, i === words.length - 1));

/** `text` cut into highlighted and plain pieces. Pieces, not HTML, so nothing needs escaping by hand. */
export function highlight(text: string, words: string[]): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const m of text.matchAll(WORD)) {
    if (!fits(m[0], words)) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** How many different searched words `text` has. */
export const wordsFound = (text: string, words: string[]): number => {
  const tokens = text.match(WORD) ?? [];
  return words.filter((word, i) => tokens.some((t) => fitsWord(t.toLowerCase(), word, i === words.length - 1))).length;
};

/**
 * The summary when it shows the match, else the passage that does, else the
 * summary (or how the page begins).
 */
export function excerpt(summary: string, passages: string[], words: string[]): string {
  let best = summary;
  let score = wordsFound(summary, words);
  for (const passage of passages) {
    const found = wordsFound(passage, words);
    if (found > score) [best, score] = [passage, found];
  }
  return cutAround(best || passages[0] || "", words);
}

function cutAround(text: string, words: string[]): string {
  if (text.length <= EXCERPT) return text;
  const first = [...text.matchAll(WORD)].find((m) => fits(m[0], words))?.index ?? 0;
  let start = first < EXCERPT * 0.6 ? 0 : first - Math.round(EXCERPT / 3);
  if (start > 0) start = text.indexOf(" ", start) + 1;
  let end = Math.min(text.length, start + EXCERPT);
  if (end < text.length) end = Math.max(text.lastIndexOf(" ", end), start + 1);
  return `${start > 0 ? "… " : ""}${text.slice(start, end).trim()}${end < text.length ? " …" : ""}`;
}

/** Text about the page rather than on it. */
const NOT_ON_PAGE = /^(meta|og|canonical|twitter|teaser)/;

/** What a visitor can read on the page, a paragraph at a time, picked by the declared field types. */
export function passages(data: Data, types: Record<string, string> = {}): string[] {
  return Object.entries(types).flatMap(([field, type]) => {
    const value = data[field];
    if (NOT_ON_PAGE.test(field)) return [];
    if (type === "text" && typeof value === "string") return clean(value);
    if (type === "markdown" && typeof value === "string") return value.split(/\n{2,}/).flatMap((p) => clean(plainMarkdown(p)));
    if (type === "richtext" && isRichTextDoc(value)) return paragraphs(value as RichNode).flatMap(clean);
    if (type === "contentArea" && Array.isArray(value)) {
      return value.flatMap((b: { data?: Data; fieldTypes?: Record<string, string> }) => (b.data ? passages(b.data, b.fieldTypes) : []));
    }
    return [];
  });
}

const clean = (text: string): string[] => {
  const one = text.replace(/\s+/g, " ").trim();
  return one && !/^https?:\S+$/.test(one) ? [one] : [];
};

const plainMarkdown = (text: string): string =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#+|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~]{1,3}(\S)/g, "$1")
    .replace(/(\S)[*_`~]{1,3}/g, "$1");

interface RichNode {
  text?: unknown;
  type?: string;
  content?: RichNode[];
}

/** Every block of a TipTap document that holds text itself. */
function paragraphs(node: RichNode): string[] {
  const children = node.content ?? [];
  if (children.some((c) => typeof c.text === "string")) return [children.map((c) => (typeof c.text === "string" ? c.text : " ")).join("")];
  return children.flatMap(paragraphs);
}
