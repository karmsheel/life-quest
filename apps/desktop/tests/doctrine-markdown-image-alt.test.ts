/**
 * The markdown image rule draws legacy `media/` and `asset:<uuid>` images, and
 * escapes alt text once, not twice.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 *   `inlineFormat` escapes the whole line first, then rewrites Markdown image
 *   syntax into an `<img>` tag. The alt/src it captures are therefore already
 *   escaped. Escaping them again printed `&quot;`, `&amp;` and `&lt;` literally
 *   in the rendered image's alt text, so `![a "quoted" phrase](media/x.png)`
 *   displayed `a &quot;quoted&quot; phrase`. The same rule now also accepts a
 *   pasted/dropped image reference from the vault's unified asset store,
 *   `asset:<uuid>`, because `saveDocumentMedia` writes those references and the
 *   doctrine renderer used to strip them.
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
 *    destination is not `media/<name>` or a well-formed `asset:<uuid>` is
 *    dropped, including traversal (`media/../secret.png`), a malformed asset
 *    ref (`asset:not-a-uuid`, `asset:../secret`, `asset:1234`), and another
 *    scheme (`https:`, `file:`, `javascript:`).
 * 4. Accepting `asset:` must not become "accept anything starting with asset:":
 *    a malformed ref that still drew an `<img>` would hand an unvalidated
 *    string to `documentMediaRead`.
 * 5. Uppercase and lowercase hex are both valid UUIDs (the vault core's
 *    `ASSET_REF` is case-insensitive); a lowercase-only rule would silently
 *    drop an image whose id was minted or rewritten in uppercase.
 * 6. The asset `<img>` carries only `data-media` and `alt`, exactly like a
 *    legacy media image — no injected attribute can ride along with the uuid.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { doctrineMarkdownToHtml } from "../src/lib/doctrine-markdown.ts";

const ASSET_ID = "3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a1b";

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

  it("renders an asset:<uuid> image with its alt text single-escaped", () => {
    const html = doctrineMarkdownToHtml(
      `![a "quoted" & <ready> shot](asset:${ASSET_ID})`,
    );
    assert.ok(
      html.includes(`<img data-media="asset:${ASSET_ID}" alt="a &quot;quoted&quot; &amp; &lt;ready&gt; shot">`),
      `expected an asset image with single-escaped alt, got: ${html}`,
    );
    assert.ok(!html.includes("&amp;quot;"), `alt text was escaped twice: ${html}`);
    assert.ok(!html.includes("&amp;amp;"), `alt text was escaped twice: ${html}`);
    assert.ok(!html.includes("&amp;lt;"), `alt text was escaped twice: ${html}`);
    const tag = /<img\b[^>]*>/.exec(html)?.[0] ?? "";
    const names = [...tag.matchAll(/\s([a-zA-Z-]+)="/g)].map((m) => m[1]);
    assert.deepEqual(names, ["data-media", "alt"], `unexpected attributes in: ${tag}`);
  });

  it("accepts an uppercase hex uuid in an asset destination", () => {
    const upper = ASSET_ID.toUpperCase();
    const html = doctrineMarkdownToHtml(`![shot](asset:${upper})`);
    assert.ok(
      html.includes(`<img data-media="asset:${upper}" alt="shot">`),
      `expected the uppercase asset ref to render, got: ${html}`,
    );
  });

  it("still refuses an image whose destination is not a media path", () => {
    const html = doctrineMarkdownToHtml("![ok](media/../secret.png)");
    assert.ok(!html.includes("<img"), `expected the image to be dropped: ${html}`);
  });

  it("drops malformed asset destinations instead of drawing an img", () => {
    const malformed = [
      "asset:not-a-uuid",
      "asset:../secret",
      "asset:1234",
      "asset:3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a1b-extra",
      "asset:3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a1g",
      "asset:",
    ];
    for (const dest of malformed) {
      const html = doctrineMarkdownToHtml(`![alt](${dest})`);
      assert.ok(!html.includes("<img"), `${dest} was drawn instead of dropped: ${html}`);
    }
  });

  it("drops asset images that use another scheme", () => {
    const otherSchemes = [
      "https://example.com/x.png",
      "file:///etc/passwd",
      "javascript:alert(1)",
    ];
    for (const dest of otherSchemes) {
      const html = doctrineMarkdownToHtml(`![alt](${dest})`);
      assert.ok(!html.includes("<img"), `${dest} was drawn instead of dropped: ${html}`);
    }
  });
});
