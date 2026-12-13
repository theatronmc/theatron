/** The web image formats an upload may be, recognised by their bytes (Sprint 177). */

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return bytes.length >= signature.length && signature.every((byte, i) => bytes[i] === byte);
}

export function isPng(bytes: Uint8Array): boolean {
  return startsWith(bytes, PNG);
}

export function isJpeg(bytes: Uint8Array): boolean {
  return startsWith(bytes, JPEG);
}

/** `RIFF....WEBP`. */
export function isWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
}

export interface ImageFormat {
  extension: string;
  /** True when the bytes really are this format: the declared type is only a first filter. */
  sniff(bytes: Uint8Array): boolean;
}

/** The web image formats an upload may be, by content type. */
export const IMAGE_FORMATS: Readonly<Record<string, ImageFormat>> = {
  "image/png": { extension: "png", sniff: isPng },
  "image/jpeg": { extension: "jpg", sniff: isJpeg },
  "image/webp": { extension: "webp", sniff: isWebp },
};
