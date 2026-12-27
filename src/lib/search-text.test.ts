import { describe, expect, it } from "vitest";
import { excerpt, highlight, passages, searchWords } from "./search-text";

const hits = (text: string, query: string) =>
  highlight(text, searchWords(query)).filter((s) => s.hit).map((s) => s.text);

describe("highlight", () => {
  it("marks whole words: half typed at the end, inflected before that", () => {
    expect(hits("Content outlives contentment", "conten")).toEqual(["Content", "contentment"]);
    expect(hits("Design systems for designers", "designs system")).toEqual(["Design", "systems"]);
    expect(hits("An article about art", "art about")).toEqual(["about", "art"]);
  });

  it("loses no text, and handles Norwegian letters and excluded words", () => {
    const text = "Få på plass årsrapporten – nå!";
    expect(highlight(text, searchWords("års")).map((s) => s.text).join("")).toBe(text);
    expect(hits(text, "års")).toEqual(["årsrapporten"]);
    expect(hits("design systems", "design -systems")).toEqual(["design"]);
  });

  it("marks nothing for a query without words", () => {
    expect(hits("Anything", '"!"')).toEqual([]);
  });
});

describe("excerpt", () => {
  const words = searchWords("migration");
  it("keeps the summary when that shows the match", () => {
    expect(excerpt("A migration story", ["migration migration"], words)).toBe("A migration story");
  });
  it("else shows the passage that does, cut at whole words around it", () => {
    const long = `${"before ".repeat(60)}the migration went well ${"after ".repeat(60)}`.trim();
    const out = excerpt("Summary", ["Nothing here", long], words);
    expect(out).toMatch(/^… (before )+the migration went well (after )+…$/);
    expect(out.length).toBeLessThan(200);
  });
  it("falls back to the summary, then to how the page begins", () => {
    expect(excerpt("Summary", ["Body"], words)).toBe("Summary");
    expect(excerpt("", ["Body"], words)).toBe("Body");
    expect(excerpt("", [], words)).toBe("");
  });
});

describe("passages", () => {
  it("reads what is on the page, blocks included, and nothing about it", () => {
    const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }, { type: "text", text: "!" }] }] });
    expect(
      passages(
        {
          heading: "Title",
          body: doc("Rich"),
          notes: "## Head\n\nSome **bold** [link](https://x.test)",
          metaTitle: "Meta",
          video: "https://x.test/v",
          mainArea: [
            { data: { quote: "Quoted", ref: "secret-id" }, fieldTypes: { quote: "text", ref: "reference" } },
            { shared: true, content: { documentId: "d" } },
          ],
        },
        { heading: "text", body: "richtext", notes: "markdown", metaTitle: "text", video: "text", mainArea: "contentArea" },
      ),
    ).toEqual(["Title", "Rich!", "Head", "Some bold link", "Quoted"]);
  });
});
