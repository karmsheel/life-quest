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
/**
 * Neutralize any line of `text` that could be mistaken for a fence marker.
 *
 * Split on every line break SQLite/Windows/Markdown might use: a bare `\r` is a
 * line break to a reader, so normalizing only `\n` would let
 * `\r--- END DAILY JOURNAL ---` close the quote. Line endings are kept as-is.
 */
const LINE_START_DASHES = /(^|\r\n|\r|\n)([ \t]*)-(?=-{2})/g;

/** Neutralize any line of `text` that could be mistaken for a fence marker. */
export function defuseFenceMarkers(text: string): string {
  return text.replace(
    LINE_START_DASHES,
    (_match, lineBreak: string, indent: string) => `${lineBreak}${indent}- `,
  );
}
