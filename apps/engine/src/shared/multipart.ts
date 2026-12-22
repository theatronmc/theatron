import { BadRequestException, PayloadTooLargeException, ServiceUnavailableException } from "@nestjs/common";
import type { Request } from "express";
import { missingObjectStorageSettings } from "engine/shared/environment/object-storage.ts";

/**
 * A Node `Buffer` fails with ERR_FORMDATA_PARSE_ERROR on Bun 1.2, so the bytes go in as a
 * `Uint8Array`. A body over the ceiling is still drained: replying 413 mid-write leaves some
 * clients waiting.
 */

export interface UploadMessages {
  notMultipart: string;
  tooLarge(maxBytes: number): string;
  malformed: string;
  missingPart(name: string): string;
  storageMissing(names: string[]): string;
}

export const ENGLISH_UPLOAD_MESSAGES: UploadMessages = {
  notMultipart: "Expected a multipart/form-data body with a `file` part.",
  tooLarge: (maxBytes) => `File exceeds the ${maxBytes}-byte upload limit.`,
  malformed: "Malformed multipart/form-data body.",
  missingPart: (name) => `Missing \`${name}\` part in the multipart body.`,
  storageMissing: (names) => `Object storage is not configured on this deployment (missing ${names.join(", ")}).`,
};

const ENVELOPE_BYTES = 8 * 1024;

export async function readMultipartForm(
  req: Request,
  options: { maxBytes: number; extraBytes?: number; messages: UploadMessages },
): Promise<FormData> {
  const { messages } = options;
  const contentType = req.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data"))
    throw new BadRequestException(messages.notMultipart);

  const ceiling = options.maxBytes + (options.extraBytes ?? 0) + ENVELOPE_BYTES;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > ceiling) {
      chunks.length = 0;
      continue;
    }
    chunks.push(buf);
  }
  if (total > ceiling) throw new PayloadTooLargeException(messages.tooLarge(options.maxBytes));

  try {
    return await new Response(new Uint8Array(Buffer.concat(chunks)), {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    throw new BadRequestException(messages.malformed);
  }
}

export function formFile(form: FormData, messages: UploadMessages, name = "file"): File {
  const part = form.get(name);
  if (!(part instanceof File)) throw new BadRequestException(messages.missingPart(name));
  return part;
}

export async function readFilePart(req: Request, maxBytes: number, messages: UploadMessages): Promise<File> {
  return formFile(await readMultipartForm(req, { maxBytes, messages }), messages);
}

export function assertObjectStorageConfigured(messages: UploadMessages): void {
  const missing = missingObjectStorageSettings();
  if (missing.length > 0) throw new ServiceUnavailableException(messages.storageMissing(missing));
}

export function declaredType(file: File): string {
  return ((file.type || "").split(";")[0] ?? "").trim().toLowerCase();
}
