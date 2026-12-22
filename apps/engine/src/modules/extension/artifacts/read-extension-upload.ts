import { BadRequestException } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { ENGLISH_UPLOAD_MESSAGES, readMultipartForm, type UploadMessages } from "engine/shared/multipart.ts";
import { MAX_EXTENSION_ARTIFACT_BYTES } from "./inspect-extension-artifact.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

const metadataSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000),
  release: z.unknown(),
});

/** An extension upload's refusals: a body that does not decode is the same "malformed" as bad metadata. */
const EXTENSION_UPLOAD_MESSAGES: UploadMessages = {
  ...ENGLISH_UPLOAD_MESSAGES,
  notMultipart: "Expected multipart file and metadata parts",
  tooLarge: () => "Extension upload exceeds byte limit",
  malformed: "Malformed extension upload metadata or file",
};

export async function readExtensionUpload(req: Request) {
  const form = await readMultipartForm(req, {
    maxBytes: MAX_EXTENSION_ARTIFACT_BYTES,
    extraBytes: 1048576,
    messages: EXTENSION_UPLOAD_MESSAGES,
  });
  try {
    const fields: string[] = [];
    form.forEach((_value, key) => fields.push(key));
    fields.sort(compareCodeUnits);
    if (fields.join() !== "file,metadata") throw new Error("Expected exactly file and metadata");
    const file = form.get("file"),
      metadata = form.get("metadata");
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > MAX_EXTENSION_ARTIFACT_BYTES ||
      typeof metadata !== "string" ||
      Buffer.byteLength(metadata) > 1048576
    )
      throw new Error("Invalid file or metadata size");
    return { bytes: Buffer.from(await file.arrayBuffer()), metadata: metadataSchema.parse(JSON.parse(metadata)) };
  } catch {
    throw new BadRequestException("Malformed extension upload metadata or file");
  }
}
