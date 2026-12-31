/**
 * Turn assistant markdown into speech-ready text chunks for NeuTTS Mini 1.
 *
 * Pure TypeScript so the E2E rig can exercise it directly. NeuTTS limits a
 * pass to ~2,000 characters / 30 seconds, so prose is split at sentence
 * boundaries into chunks comfortably below that ceiling (1,500 chars default).
 */

const DEFAULT_MAX_CHARS = 1500;

function stripMarkdown(markdown: string): string {
  let text = markdown;

  // Fenced code blocks (``` and ~~~) are not read aloud.
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/~~~[\s\S]*?~~~/g, " ");

  // Images: ![alt](path "title") disappears entirely.
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");

  // Links: [label](url) reads as the label.
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  // Inline code: drop the backticks but keep the code word.
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/`/g, "");

  // Bare URLs are noise when spoken.
  text = text.replace(/https?:\/\/[^\s<>)"']+/g, " ");

  // Markdown tables/divider/heading/quote/list line prefixes.
  text = text
    .split(/\r?\n/)
    .map((line) => {
      let next = line;
      next = next.replace(/^\s{0,3}#{1,6}\s+/, ""); // heading
      next = next.replace(/^\s{0,3}>\s?/, ""); // blockquote
      next = next.replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/, ""); // list item
      next = next.replace(/^\s*(?:[-*_]\s*){3,}$/, " "); // horizontal rule
      return next;
    })
    .join("\n");

  // Emphasis / strikethrough markers.
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s.,!?;:)]|$)/g, "$1$2");
  text = text.replace(/~~([^~]+)~~/g, "$1");
  text = text.replace(/\*/g, "");
  // Remaining underscores inside words (snake_case) are kept; only paired
  // emphasis underscores were removed above.

  // Collapse whitespace.
  text = text.replace(/\s+/g, " ").trim();
  return text;
}

function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  // Sentence ends: ., !, ?, … optionally followed by closing quotes/brackets,
  // plus CJK full stops/exclamation/question marks.
  const boundary = /[.!?…]+["'”’)\]]*|[。！？]+/g;
  let match: RegExpExecArray | null;
  while ((match = boundary.exec(text)) !== null) {
    const end = match.index + match[0].length;
    // Require whitespace or end-of-string after Latin punctuation so decimals
    // and abbreviations like "v0.4.4" or "e.g." do not split mid-token.
    const nextChar = text[end];
    const isCjk = /[。！？]/.test(match[0]);
    if (!isCjk) {
      const followedBySpaceOrEnd =
        end >= text.length || /[\s"'”’)\]]/.test(nextChar ?? " ");
      if (!followedBySpaceOrEnd) continue;
    }
    const piece = text.slice(start, end).trim();
    if (piece) sentences.push(piece);
    start = end;
    while (start < text.length && /\s/.test(text[start]!)) start += 1;
  }
  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences.length > 0 ? sentences : text.trim() ? [text.trim()] : [];
}

function hardSplit(text: string, maxChars: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(" ", maxChars);
    if (cut < Math.floor(maxChars * 0.4)) cut = maxChars;
    const head = rest.slice(0, cut).trim();
    if (head) parts.push(head);
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Prepare speech chunks from assistant markdown. Returns [] when there is
 * nothing speakable (e.g. a code-only reply).
 */
export function prepareSpeechChunks(
  markdown: string,
  maxChars = DEFAULT_MAX_CHARS,
): string[] {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : DEFAULT_MAX_CHARS;
  const cleaned = stripMarkdown(markdown ?? "");
  if (!cleaned) return [];

  const sentences = splitSentences(cleaned);
  const chunks: string[] = [];
  let current = "";

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = "";
  };

  const append = (piece: string) => {
    if (!current) {
      current = piece;
      return;
    }
    const candidate = `${current} ${piece}`;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      flush();
      current = piece;
    }
  };

  for (const sentence of sentences) {
    if (sentence.length <= limit) {
      append(sentence);
      continue;
    }
    flush();
    for (const part of hardSplit(sentence, limit)) {
      chunks.push(part);
    }
  }
  flush();
  return chunks.filter((chunk) => chunk.length > 0);
}
