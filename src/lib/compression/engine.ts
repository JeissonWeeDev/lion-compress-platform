/**
 * Pure compression helpers — no browser globals, fully testable with Vitest.
 */

import type { CompressionSettings } from "@/types/compression";
import { IMAGE_PRESETS } from "./presets";

// ─── Format resolution ─────────────────────────────────────────────────────────

const MIME_MAP: Record<string, { mime: string; ext: string }> = {
  "image/jpeg": { mime: "image/jpeg", ext: "jpeg" },
  "image/jpg":  { mime: "image/jpeg", ext: "jpeg" },
  "image/png":  { mime: "image/png",  ext: "png"  },
  "image/webp": { mime: "image/webp", ext: "webp" },
  "image/avif": { mime: "image/avif", ext: "avif" },
};

/**
 * Returns the MIME type and file extension to use for encoding.
 * When outputFormat is "same", derives it from the source MIME.
 * Falls back to JPEG for unknown source types.
 */
export function resolveOutputMime(
  settings: CompressionSettings,
  sourceMime: string
): { mime: string; ext: string } {
  if (settings.outputFormat !== "same") {
    const fmt = settings.outputFormat; // "webp" | "avif" | "jpeg" | "png"
    return {
      mime: fmt === "jpeg" ? "image/jpeg" : `image/${fmt}`,
      ext: fmt,
    };
  }
  return MIME_MAP[sourceMime] ?? { mime: "image/jpeg", ext: "jpeg" };
}

// ─── Quality resolution ────────────────────────────────────────────────────────

/**
 * Returns the encoding quality as a 0–1 float.
 * PNG is always lossless so this returns 1 regardless of mode.
 */
export function resolveQuality(
  settings: CompressionSettings,
  mime: string
): number {
  const { mode, quality } = settings;

  if (mode === "custom") return quality / 100;

  const preset = IMAGE_PRESETS[mode];
  if (mime.includes("webp"))  return preset.webpQuality  / 100;
  if (mime.includes("avif"))  return preset.avifQuality  / 100;
  if (mime.includes("jpeg"))  return preset.jpegQuality  / 100;
  return 1; // PNG — quality param is ignored by canvas
}

// ─── PNG-specific compression level ───────────────────────────────────────────

/**
 * Maps mode/quality to an oxipng optimization level (0–6).
 * Oxipng is always lossless — the level only affects compression effort vs speed.
 * Higher level = smaller file but slower.
 *
 *   lossless → 4  (thorough, user expects smallest possible)
 *   balanced → 2  (fast, good enough for batch compression)
 *   custom   → 1–6 mapped from the quality slider
 *              (quality=100 → max effort, quality=1 → min effort)
 */
// Oxipng effort grows with both level and pixel count. On very large inputs the
// higher levels can spike memory and stall the worker for minutes, so cap them.
const PNG_LEVEL_CAP_LARGE = 50 * 1024 * 1024;  // > 50 MB  → max level 2
const PNG_LEVEL_CAP_HUGE  = 150 * 1024 * 1024; // > 150 MB → max level 1

export function resolvePngLevel(
  settings: CompressionSettings,
  fileSizeBytes?: number
): number {
  let level: number;
  if (settings.mode === "lossless") level = 4;
  else if (settings.mode === "balanced") level = 2;
  // custom: quality 1–100 → level 1–6
  else level = Math.max(1, Math.round((settings.quality / 100) * 6));

  if (fileSizeBytes !== undefined) {
    if (fileSizeBytes > PNG_LEVEL_CAP_HUGE) level = Math.min(level, 1);
    else if (fileSizeBytes > PNG_LEVEL_CAP_LARGE) level = Math.min(level, 2);
  }
  return level;
}

// ─── Output selection ──────────────────────────────────────────────────────────

/**
 * Decides which blob to ship: the compressed candidate only when it is
 * strictly smaller than the original. On a tie (or when larger) the original
 * is kept and `keptOriginal` is true so the UI can explain why.
 */
export function pickSmaller<T extends { size: number }>(
  original: T,
  candidate: T
): { blob: T; keptOriginal: boolean } {
  return candidate.size >= original.size
    ? { blob: original, keptOriginal: true }
    : { blob: candidate, keptOriginal: false };
}

/** Validates the PNG file signature before trusting an encoder's output. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export function hasPngSignature(data: ArrayBuffer): boolean {
  if (data.byteLength < PNG_SIGNATURE.length) return false;
  const head = new Uint8Array(data, 0, PNG_SIGNATURE.length);
  return PNG_SIGNATURE.every((byte, i) => head[i] === byte);
}

// ─── Savings ───────────────────────────────────────────────────────────────────

/** Returns savings as a 0–100 percentage (never negative). */
export function calcSavings(originalSize: number, compressedSize: number): number {
  if (originalSize === 0) return 0;
  return Math.max(0, ((originalSize - compressedSize) / originalSize) * 100);
}
