/**
 * Turning an operator-picked `File` into the shape the asset store's save call
 * wants, and the small formatters the Library cards use.
 *
 * Any file is accepted: the vault sniffs the leading bytes, refuses active
 * content, bounds the size and classifies the kind, so this module does not
 * filter by extension — a `.pdf` the operator drops is a PDF, and a `.zip` is
 * `other`. Only the canvas is read here, and only from a decode of an image's
 * own bytes; a document has no canvas and the store does not need one.
 */
export type PreparedAsset = {
  bytes: Uint8Array;
  mime: string;
  name: string;
  width: number | null;
  height: number | null;
};

/** Images are decoded for their canvas; anything else is read and sent whole. */
const IMAGE_MIME = /^image\/(png|jpeg|gif|webp)$/i;

export async function prepareAssetFile(file: File): Promise<PreparedAsset> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let width: number | null = null;
  let height: number | null = null;
  const looksImage = IMAGE_MIME.test(file.type) || /\.(png|jpe?g|gif|webp)$/i.test(file.name);
  if (looksImage) {
    try {
      const bitmap = await createImageBitmap(new Blob([bytes], { type: file.type }));
      width = bitmap.width;
      height = bitmap.height;
      bitmap.close();
    } catch {
      // The vault still stores the bytes; the card just cannot reserve space.
    }
  }
  return { bytes, mime: file.type, name: file.name, width, height };
}

/** Bytes in the operator's units, for a card's sub line. */
export function formatAssetBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** The badge a non-image card wears: the kind, in the operator's words. */
export function assetKindLabel(kind: string): string {
  switch (kind) {
    case "pdf":
      return "PDF";
    case "document":
      return "Document";
    case "video":
      return "Video";
    case "audio":
      return "Audio";
    case "link":
      return "Link";
    case "image":
      return "Image";
    default:
      return "File";
  }
}
