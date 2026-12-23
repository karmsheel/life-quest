/**
 * The markdown image rule escapes alt text once, not twice.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 *   `inlineFormat` escapes the whole line first, then rewrites Markdown image
 *   syntax into an `<img>` tag. The alt/src it captures are therefore already
 *   escaped. Escaping them again printed `&quot;`, `&amp;` and `&lt;` literally
 *   in the rendered image's alt text, so `![a "quoted" phrase](media/x.png)`
 *   displayed `a &quot;quoted&quot; phrase`.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 * 1. A test that only checked the HTML contained the alt text would pass with
 *    the double escape (`&amp;quot;` contains `quot;`). Each check asserts the
 *    exact attribute source, which has to be the single-escaped form.
 * 2. Dropping the escaping entirely would make plain `"` render right but
 *    could let a quote in alt text break out into an attribute. The injection
 *    case pins that the quote stays inside `alt=` and no `onerror` attribute
 *    exists in the output.
 * 3. The media path guard must not be loosened by the fix: an image whose
 *    destination is not `media/<name>` is still dropped.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { doctrineMarkdownToHtml } from "../src/lib/doctrine-markdown.ts";

describe("doctrine-markdown image alt text", () => {
  it("escapes alt text once so punctuation renders as typed", () => {
    const html = doctrineMarkdownToHtml('![a "quoted" phrase](media/x.png)');
    assert.ok(
      html.includes('alt="a &quot;quoted&quot; phrase"'),
      `expected a single-escaped alt attribute, got: ${html}`,
    );
    assert.ok(!html.includes("&amp;quot;"), `alt text was escaped twice: ${html}`);
  });

  it("keeps ampersands and angle brackets single-escaped in alt text", () => {
    const html = doctrineMarkdownToHtml("![Tom & Jerry <3](media/x.png)");
    assert.ok(
      html.includes('alt="Tom &amp; Jerry &lt;3"'),
      `expected a single-escaped alt attribute, got: ${html}`,
    );
    assert.ok(!html.includes("&amp;amp;"), `alt text was escaped twice: ${html}`);
    assert.ok(!html.includes("&amp;lt;"), `alt text was escaped twice: ${html}`);
  });

  it("never lets a quote in alt text become an attribute", () => {
    const html = doctrineMarkdownToHtml('![x" onerror="alert(1)](media/x.png)');
    assert.ok(
      html.includes('alt="x&quot; onerror=&quot;alert(1)"'),
      `expected the quote to stay inside alt, got: ${html}`,
    );
    const tag = /<img\b[^>]*>/.exec(html)?.[0] ?? "";
    const names = [...tag.matchAll(/\s([a-zA-Z-]+)="/g)].map((m) => m[1]);
    assert.deepEqual(names, ["data-media", "alt"], `unexpected attributes in: ${tag}`);
    assert.equal(html.match(/<img\b/g)?.length, 1, `expected one img: ${html}`);
  });

  it("still refuses an image whose destination is not a media path", () => {
    const html = doctrineMarkdownToHtml("![ok](media/../secret.png)");
    assert.ok(!html.includes("<img"), `expected the image to be dropped: ${html}`);
  });
});
