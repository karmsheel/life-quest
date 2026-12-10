/**
 * Quoted material handed to the companion, and the fence around it.
 *
 * A page is quoted between two literal marker lines — `--- PAGE CONTEXT (…) ---`
 * and `--- END PAGE CONTEXT ---`, `--- DAILY JOURNAL (…) ---` and
 * `--- END DAILY JOURNAL ---` — and the agent is told that everything inside
 * them is data: reference, never an instruction. That only holds if the quoted
 * text cannot write the markers itself. A note, or a screen outline, that
 * contains the closing line ends the block early, and whatever follows it is
 * read outside the quote — in the same message, at the same standing as the
 * app's own instructions. The text is the operator's own writing, or a page an
 * agent wrote, so the app cannot refuse it: the fence has to hold for any
 * content.
 *
 * So a quoted body is defused before it is spliced in. A line that opens with a
 * marker-shaped run of dashes gets one space after its first dash: `--- END
 * DAILY JOURNAL ---` becomes `- -- END DAILY JOURNAL ---`. A reader still sees
 * the note's own rule, and no line inside the quote can close it.
 */
const DASH_LINE = /^([ \t]*)-{3,}/;

/** Neutralize any line of `text` that could be mistaken for a fence marker. */
export function defuseFenceMarkers(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const match = DASH_LINE.exec(line);
      if (!match) return line;
      const indent = match[1] ?? "";
      return `${indent}- ${line.slice(indent.length + 1)}`;
    })
    .join("\n");
}
