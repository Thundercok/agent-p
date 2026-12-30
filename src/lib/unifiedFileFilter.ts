/**
 * Classifies user-selected or dropped files so Agent-P can route PDFs, standalone images,
 * and plain text / Markdown files into one unified reading workspace.
 */
export type UnifiedFileKind = "pdf" | "image" | "text" | "unsupported";

export const UNIFIED_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff"] as const;
export const UNIFIED_TEXT_EXTENSIONS = [".txt", ".md", ".markdown"] as const;

export const UNIFIED_IMAGE_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff";
export const UNIFIED_TEXT_ACCEPT = "text/plain,text/markdown,.txt,.md,.markdown";
export const UNIFIED_FILE_ACCEPT = `application/pdf,.pdf,${UNIFIED_IMAGE_ACCEPT},${UNIFIED_TEXT_ACCEPT}`;

function lowerExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

export function isMarkdownFile(file: Pick<File, "name" | "type">): boolean {
  const ext = lowerExt(file.name);
  return ext === ".md" || ext === ".markdown" || file.type === "text/markdown";
}

export function classifyFile(file: Pick<File, "name" | "type">): UnifiedFileKind {
  const ext = lowerExt(file.name);
  const type = (file.type || "").toLowerCase();

  if (ext === ".pdf" || type === "application/pdf") return "pdf";

  if (
    type === "image/svg+xml" ||
    ext === ".svg"
  ) {
    return "unsupported";
  }

  if (
    (type.startsWith("image/") && type !== "image/svg+xml") ||
    (UNIFIED_IMAGE_EXTENSIONS as readonly string[]).includes(ext)
  ) {
    return "image";
  }

  if (
    type === "text/plain" ||
    type === "text/markdown" ||
    (UNIFIED_TEXT_EXTENSIONS as readonly string[]).includes(ext)
  ) {
    return "text";
  }

  return "unsupported";
}

export interface PartitionedFiles {
  pdfs: File[];
  images: File[];
  texts: File[];
  unsupported: File[];
}

export function partitionFiles(files: ArrayLike<File>): PartitionedFiles {
  const out: PartitionedFiles = { pdfs: [], images: [], texts: [], unsupported: [] };
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f) continue;
    const kind = classifyFile(f);
    if (kind === "pdf") out.pdfs.push(f);
    else if (kind === "image") out.images.push(f);
    else if (kind === "text") out.texts.push(f);
    else out.unsupported.push(f);
  }
  return out;
}
