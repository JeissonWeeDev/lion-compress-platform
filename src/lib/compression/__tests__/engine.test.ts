import { describe, it, expect } from "vitest";
import {
  resolveOutputMime,
  resolveQuality,
  resolvePngLevel,
  calcSavings,
  pickSmaller,
  hasPngSignature,
} from "../engine";
import type { CompressionSettings } from "@/types/compression";

const BASE: CompressionSettings = {
  mode:           "balanced",
  quality:        82,
  outputFormat:   "same",
  stripMetadata:  true,
};

// ─── resolveOutputMime ─────────────────────────────────────────────────────────

describe("resolveOutputMime", () => {
  describe("outputFormat = 'same'", () => {
    it("preserves JPEG", () => {
      expect(resolveOutputMime(BASE, "image/jpeg")).toEqual({ mime: "image/jpeg", ext: "jpeg" });
    });

    it("maps image/jpg alias to image/jpeg", () => {
      expect(resolveOutputMime(BASE, "image/jpg")).toEqual({ mime: "image/jpeg", ext: "jpeg" });
    });

    it("preserves PNG", () => {
      expect(resolveOutputMime(BASE, "image/png")).toEqual({ mime: "image/png", ext: "png" });
    });

    it("preserves WebP", () => {
      expect(resolveOutputMime(BASE, "image/webp")).toEqual({ mime: "image/webp", ext: "webp" });
    });

    it("preserves AVIF", () => {
      expect(resolveOutputMime(BASE, "image/avif")).toEqual({ mime: "image/avif", ext: "avif" });
    });

    it("falls back to JPEG for unknown source MIME", () => {
      expect(resolveOutputMime(BASE, "image/bmp")).toEqual({ mime: "image/jpeg", ext: "jpeg" });
    });
  });

  describe("explicit output format", () => {
    it("converts to WebP regardless of source", () => {
      const s = { ...BASE, outputFormat: "webp" } as CompressionSettings;
      expect(resolveOutputMime(s, "image/jpeg")).toEqual({ mime: "image/webp", ext: "webp" });
    });

    it("converts to JPEG (mime: image/jpeg)", () => {
      const s = { ...BASE, outputFormat: "jpeg" } as CompressionSettings;
      expect(resolveOutputMime(s, "image/png")).toEqual({ mime: "image/jpeg", ext: "jpeg" });
    });

    it("converts to PNG", () => {
      const s = { ...BASE, outputFormat: "png" } as CompressionSettings;
      expect(resolveOutputMime(s, "image/jpeg")).toEqual({ mime: "image/png", ext: "png" });
    });

    it("converts to AVIF", () => {
      const s = { ...BASE, outputFormat: "avif" } as CompressionSettings;
      expect(resolveOutputMime(s, "image/jpeg")).toEqual({ mime: "image/avif", ext: "avif" });
    });
  });
});

// ─── resolveQuality ───────────────────────────────────────────────────────────

describe("resolveQuality", () => {
  describe("balanced mode (preset)", () => {
    it("returns 82% for JPEG", () => {
      expect(resolveQuality(BASE, "image/jpeg")).toBeCloseTo(0.82);
    });

    it("returns 80% for WebP", () => {
      expect(resolveQuality(BASE, "image/webp")).toBeCloseTo(0.80);
    });

    it("returns 65% for AVIF", () => {
      expect(resolveQuality(BASE, "image/avif")).toBeCloseTo(0.65);
    });

    it("returns 1.0 for PNG (lossless always)", () => {
      expect(resolveQuality(BASE, "image/png")).toBe(1);
    });
  });

  describe("lossless mode", () => {
    const s = { ...BASE, mode: "lossless" } as CompressionSettings;

    it("returns 1.0 for JPEG", () => {
      expect(resolveQuality(s, "image/jpeg")).toBe(1);
    });

    it("returns 1.0 for WebP", () => {
      expect(resolveQuality(s, "image/webp")).toBe(1);
    });
  });

  describe("custom mode", () => {
    it("uses slider value ÷ 100", () => {
      const s = { ...BASE, mode: "custom", quality: 70 } as CompressionSettings;
      expect(resolveQuality(s, "image/jpeg")).toBeCloseTo(0.70);
    });

    it("handles quality = 1 (minimum)", () => {
      const s = { ...BASE, mode: "custom", quality: 1 } as CompressionSettings;
      expect(resolveQuality(s, "image/jpeg")).toBeCloseTo(0.01);
    });

    it("handles quality = 100 (maximum)", () => {
      const s = { ...BASE, mode: "custom", quality: 100 } as CompressionSettings;
      expect(resolveQuality(s, "image/jpeg")).toBeCloseTo(1.0);
    });
  });
});

// ─── resolvePngLevel ──────────────────────────────────────────────────────────

describe("resolvePngLevel", () => {
  it("returns level 4 for lossless mode", () => {
    expect(resolvePngLevel({ ...BASE, mode: "lossless" })).toBe(4);
  });

  it("returns level 2 for balanced mode", () => {
    expect(resolvePngLevel({ ...BASE, mode: "balanced" })).toBe(2);
  });

  it("maps quality=100 to level 6 in custom mode", () => {
    expect(resolvePngLevel({ ...BASE, mode: "custom", quality: 100 })).toBe(6);
  });

  it("maps quality=50 to level 3 in custom mode", () => {
    expect(resolvePngLevel({ ...BASE, mode: "custom", quality: 50 })).toBe(3);
  });

  it("maps quality=1 to minimum level 1 in custom mode", () => {
    expect(resolvePngLevel({ ...BASE, mode: "custom", quality: 1 })).toBe(1);
  });

  describe("size-based caps (avoid memory spikes on huge inputs)", () => {
    const MB = 1024 * 1024;

    it("does not cap when no file size is given (back-compat)", () => {
      expect(resolvePngLevel({ ...BASE, mode: "lossless" })).toBe(4);
    });

    it("leaves files under the caps untouched", () => {
      const s = { ...BASE, mode: "lossless" } as CompressionSettings;
      expect(resolvePngLevel(s, 10 * MB)).toBe(4);
      expect(resolvePngLevel(s, 50 * MB)).toBe(4); // boundary: not > 50 MB
    });

    it("caps level at 2 above 50 MB", () => {
      expect(resolvePngLevel({ ...BASE, mode: "lossless" }, 51 * MB)).toBe(2);
      expect(resolvePngLevel({ ...BASE, mode: "custom", quality: 100 }, 60 * MB)).toBe(2);
    });

    it("caps level at 1 above 150 MB", () => {
      expect(resolvePngLevel({ ...BASE, mode: "lossless" }, 151 * MB)).toBe(1);
    });

    it("never raises the level, only lowers it", () => {
      // balanced already maps to level 2 — the huge cap lowers it to 1
      expect(resolvePngLevel({ ...BASE, mode: "balanced" }, 200 * MB)).toBe(1);
      // custom quality=1 → level 1 stays 1 even on huge files
      expect(resolvePngLevel({ ...BASE, mode: "custom", quality: 1 }, 200 * MB)).toBe(1);
    });
  });
});

// ─── pickSmaller ───────────────────────────────────────────────────────────────

describe("pickSmaller", () => {
  it("ships the candidate when it is strictly smaller", () => {
    const original  = { size: 1000 };
    const candidate = { size: 800 };
    expect(pickSmaller(original, candidate)).toEqual({ blob: candidate, keptOriginal: false });
  });

  it("keeps the original on a tie (never ships a same-size file as 'compressed')", () => {
    const original  = { size: 1000 };
    const candidate = { size: 1000 };
    expect(pickSmaller(original, candidate)).toEqual({ blob: original, keptOriginal: true });
  });

  it("keeps the original when the candidate is larger", () => {
    const original  = { size: 500 };
    const candidate = { size: 900 };
    expect(pickSmaller(original, candidate)).toEqual({ blob: original, keptOriginal: true });
  });

  it("works with zero-size inputs", () => {
    const original  = { size: 0 };
    const candidate = { size: 0 };
    expect(pickSmaller(original, candidate)).toEqual({ blob: original, keptOriginal: true });
  });
});

// ─── hasPngSignature ───────────────────────────────────────────────────────────

describe("hasPngSignature", () => {
  const pngHeader = (extra = 8) => {
    const buf  = new ArrayBuffer(8 + extra);
    const view = new Uint8Array(buf);
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].forEach((b, i) => (view[i] = b));
    return buf;
  };

  it("accepts a buffer with a valid PNG signature", () => {
    expect(hasPngSignature(pngHeader())).toBe(true);
  });

  it("accepts a buffer that is exactly the signature", () => {
    expect(hasPngSignature(pngHeader(0))).toBe(true);
  });

  it("rejects a buffer shorter than the signature", () => {
    expect(hasPngSignature(new ArrayBuffer(4))).toBe(false);
  });

  it("rejects non-PNG data (e.g. a JPEG)", () => {
    const jpeg   = new ArrayBuffer(16); // FF D8 FF ...
    new Uint8Array(jpeg)[0] = 0xff;
    expect(hasPngSignature(jpeg)).toBe(false);
  });

  it("rejects an empty buffer", () => {
    expect(hasPngSignature(new ArrayBuffer(0))).toBe(false);
  });
});

// ─── calcSavings ──────────────────────────────────────────────────────────────

describe("calcSavings", () => {
  it("computes 50% savings correctly", () => {
    expect(calcSavings(1_000_000, 500_000)).toBeCloseTo(50);
  });

  it("computes ~74% savings for a typical JPEG", () => {
    expect(calcSavings(4_000_000, 1_050_000)).toBeCloseTo(73.75);
  });

  it("returns 0 when compressed ≥ original (no negative savings)", () => {
    expect(calcSavings(500_000, 600_000)).toBe(0);
    expect(calcSavings(500_000, 500_000)).toBe(0);
  });

  it("returns 0 when originalSize is 0 (avoids division by zero)", () => {
    expect(calcSavings(0, 0)).toBe(0);
  });

  it("returns 100% when compressed size is 0", () => {
    expect(calcSavings(1_000_000, 0)).toBe(100);
  });
});
