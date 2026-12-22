import { BadRequestException, PayloadTooLargeException, ServiceUnavailableException } from "@nestjs/common";
import type { Request } from "express";
import { missingObjectStorageSettings } from "engine/shared/environment/object-storage.ts";

/**
 * The engine's one multipart reader (Sprint 177), for every route that takes an uploaded file.
 *
 * ## Why the body is parsed by hand
 *
 * Nest's `FileInterceptor` needs `multer`, which is NOT a dependency of this workspace, and adding
 * a body-parsing dependency to gain what the runtime already provides is a poor trade. The engine
 * runs on Bun, whose `Response#formData()` decodes multipart natively — so the raw request bytes
 * are read off the Express stream (with the ceiling enforced DURING the read, not after) and handed
 * to the platform parser. Express' own `json`/`urlencoded` parsers ignore `multipart/form-data`, so
 * the stream is still intact when a controller hands the request here.
 *
 * Note the `Uint8Array`: `new Response(nodeBuffer, …).formData()` fails on Bun 1.2 with
 * ERR_FORMDATA_PARSE_ERROR, while the same bytes as a `Uint8Array` parse fine.
 *
 * ## Draining past the ceiling
 *
 * The body is DRAINED even once it is known to be too large — bytes past the ceiling are counted
 * and dropped rather than buffered. Answering 413 while the client is still writing leaves a
 * half-sent request on the socket, which some clients wait out instead of reading the response;
 * memory is bounded either way because nothing past the ceiling is kept.
 */

/**
 * What a refusal says. Each caller passes its own (usually `ENGLISH_UPLOAD_MESSAGES`, sometimes with
 * a friendlier override), and the move to one reader changed no caller's text.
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

/** Room for the multipart envelope (boundaries, part headers) over a caller's own byte ceiling. */
const ENVELOPE_BYTES = 8 * 1024;

/**
 * Reads a multipart body of at most `maxBytes` of content (plus the envelope, and `extraBytes` for
 * callers that also take text parts). The exact size check on a decoded file is the caller's.
 */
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

/** The named file part of a decoded form; 400 when it is absent or not a file. */
export function formFile(form: FormData, messages: UploadMessages, name = "file"): File {
  const part = form.get(name);
  if (!(part instanceof File)) throw new BadRequestException(messages.missingPart(name));
  return part;
}

/** The request's `file` part, read under `maxBytes`: the common single-file upload. */
export async function readFilePart(req: Request, maxBytes: number, messages: UploadMessages): Promise<File> {
  return formFile(await readMultipartForm(req, { maxBytes, messages }), messages);
}

/**
 * A missing bucket, region or public base would otherwise surface as an AWS SDK stack trace (or,
 * worse, `getPublicUrl` handing back a bare key that looks like a relative URL and gets saved).
 * Fail loudly and early instead.
 */
export function assertObjectStorageConfigured(messages: UploadMessages): void {
  const missing = missingObjectStorageSettings();
  if (missing.length > 0) throw new ServiceUnavailableException(messages.storageMissing(missing));
}

/** A part's declared content type, without parameters, lowercased. */
export function declaredType(file: File): string {
  return ((file.type || "").split(";")[0] ?? "").trim().toLowerCase();
}
