/**
 * JSON-LD for a <script> element. The values come from content, and a "</script>"
 * inside a title would otherwise close the element and run what follows, so
 * every "<" is escaped (JSON reads \u003c as the same character).
 */
export const jsonLdScript = (node: unknown): string => JSON.stringify(node).replace(/</g, "\\u003c");
