import "server-only";

import sharp from "sharp";
import { MAX_IMAGE_BASE64_CHARS } from "./ai/models";

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB

export type PhotoType = { mime: "image/jpeg" | "image/png" | "image/webp" | "image/heic"; ext: string };

/**
 * Detects the real image type from the file's first bytes (the client's
 * Content-Type can't be trusted). Returns null for anything else.
 */
export function detectPhotoType(bytes: Uint8Array): PhotoType | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (bytes.length >= 8 && ascii(1, 4) === "PNG" && bytes[0] === 0x89) {
    return { mime: "image/png", ext: "png" };
  }
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  if (bytes.length >= 12 && ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand)) {
      return { mime: "image/heic", ext: "heic" };
    }
  }
  return null;
}

export class ImageUnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageUnreadableError";
  }
}

/**
 * Shrinks a photo until its base64 form fits the AI gateway's token budget.
 * Returns a JPEG data URL. HEIC is decoded with heic-convert first, because
 * sharp's prebuilt binaries cannot read it.
 */
export async function prepareImageForVision(bytes: Buffer, type: PhotoType): Promise<string> {
  let input = bytes;
  if (type.mime === "image/heic") {
    input = await heicToJpeg(bytes);
  }

  const steps: Array<[number, number]> = [
    [1024, 72],
    [896, 68],
    [768, 64],
    [640, 60],
    [512, 58],
    [384, 55],
  ];
  for (const [size, quality] of steps) {
    let out: Buffer;
    try {
      out = await sharp(input)
        .rotate() // respect phone EXIF orientation
        .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
    } catch {
      throw new ImageUnreadableError("The photo could not be read. Please retake it or send a JPEG.");
    }
    const base64Length = Math.ceil(out.length / 3) * 4;
    if (base64Length <= MAX_IMAGE_BASE64_CHARS) {
      return `data:image/jpeg;base64,${out.toString("base64")}`;
    }
  }
  throw new ImageUnreadableError("The photo is too detailed to send to the AI, even after shrinking it.");
}

async function heicToJpeg(bytes: Buffer): Promise<Buffer> {
  try {
    const { default: convert } = await import("heic-convert");
    const out = await convert({ buffer: bytes, format: "JPEG", quality: 0.9 });
    return Buffer.from(out);
  } catch {
    throw new ImageUnreadableError("This HEIC photo could not be read. Please send a JPEG instead.");
  }
}
