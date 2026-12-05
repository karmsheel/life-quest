/**
 * What a stored file's NAME may be, separately from the type its sender claims.
 *
 * WHY AN EXTENSION CHECK EXISTS AT ALL:
 *
 * Both writers of a generic vault file — the composer's attachment store and a
 * database `file` cell — refuse an active-content MIME the caller declares
 * (`text/html`, `image/svg+xml`, `application/javascript`,
 * `application/x-msdownload`, …). That check is necessary and not sufficient:
 * the MIME is the *renderer's* claim about the file, and on Windows it comes
 * from the OS's extension map. Two ordinary cases get through:
 *
 *  - `.js` maps to `text/plain`, not `application/javascript`;
 *  - `.bat`, `.cmd`, `.ps1`, `.vbs`, `.hta`, `.lnk`, `.reg`, `.sh` and friends
 *    map to `text/plain` or to nothing at all.
 *
 * The stored file keeps the operator's extension, because the agent's file
 * tools and the operator both use it to recognise the file. So a script dropped
 * on the composer used to land in the vault with a name that runs when opened,
 * which is exactly the thing the refusal says it does not do ("an `.html` or a
 * shell script inside the vault is a thing it could be talked into running").
 *
 * The extension is the honest input here: it is what the file will keep, and
 * what the OS uses to decide how to open it. The rule is therefore "refuse by
 * declared type OR by the extension the file keeps", applied after the name has
 * been reduced to one safe segment.
 *
 * WHAT IS NOT REFUSED: source files a person may legitimately want to read in
 * the vault (`.py`, `.rb`, `.pl`, `.ts`, `.rs`) and archives or documents. The
 * line is "the OS opens this by running it", not "this file contains code".
 */

import path from "node:path";

/**
 * Extensions that execute, install, or run script when the file is opened.
 *
 * Grouped the way the security page groups them, so the list can be read
 * against it: web documents that carry script, script hosts, shell scripts,
 * Windows executables and installers, and the shortcut/registration formats
 * that launch something else.
 */
export const ACTIVE_CONTENT_EXTENSIONS: readonly string[] = [
  // Documents that are also programs.
  "html",
  "htm",
  "xhtml",
  "xht",
  "shtml",
  "svg",
  "svgz",
  "hta",
  "chm",
  // Script that a double-click runs on Windows or by association.
  "js",
  "mjs",
  "cjs",
  "jse",
  "vbs",
  "vbe",
  "wsf",
  "wsh",
  "bat",
  "cmd",
  "ps1",
  "psm1",
  // Shell scripts.
  "sh",
  "bash",
  "zsh",
  "fish",
  "csh",
  "ksh",
  "run",
  // Executables, installers and packaged programs.
  "exe",
  "com",
  "scr",
  "pif",
  "msi",
  "msix",
  "appx",
  "msp",
  "cpl",
  "jar",
  "appimage",
  "dll",
  "ocx",
  // Formats that launch or register something else.
  "lnk",
  "url",
  "reg",
  "scf",
  "inf",
  "gadget",
  "application",
  "appref-ms",
  "desktop",
  "command",
  "workflow",
  "scpt",
];

const ACTIVE = new Set<string>(ACTIVE_CONTENT_EXTENSIONS);

/**
 * Whether this file name keeps an extension the OS opens by executing it.
 *
 * Trailing dots and spaces are stripped first, because Windows ignores them:
 * `payload.js.` runs as `payload.js` while `path.extname` of the raw string is
 * `.`. The check is on the last segment only — `notes.html.txt` is a text file
 * and is allowed, which matches how the OS treats it.
 */
export function isActiveContentName(name: string): boolean {
  const trimmed = String(name ?? "")
    .trim()
    .replace(/[. ]+$/, "");
  const ext = path.extname(trimmed).slice(1).toLowerCase();
  return ACTIVE.has(ext);
}

/**
 * The operator's sentence for that refusal, naming the extension rather than a
 * MIME the file never declared. Same shape as the MIME refusal beside it.
 */
export function activeContentRefusal(name: string): string {
  const trimmed = String(name ?? "")
    .trim()
    .replace(/[. ]+$/, "");
  const ext = path.extname(trimmed).toLowerCase();
  return ext
    ? `Files of type ${ext} are not stored in the vault.`
    : "That file name is not stored in the vault.";
}
