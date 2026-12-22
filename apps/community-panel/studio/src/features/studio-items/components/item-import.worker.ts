/// <reference lib="webworker" />

import {
  collectImportFiles,
  collectZipFiles,
  discoverItemModelsWithFailures,
  ItemImportError,
  type ImportFile,
  type ItemImportCode,
  type ItemImportDiscovery,
  type ItemImportParams,
} from "@/components/item-editor/item-import";

type ImportWorkerRequest = { id: string; mode: "files"; files: File[] } | { id: string; mode: "zip"; files: [File] };

type ImportWorkerResponse =
  | { id: string; ok: true; files: ImportFile[]; discovery: ItemImportDiscovery }
  | { id: string; ok: false; error: string; issue: { code: ItemImportCode; params: ItemImportParams } };

self.onmessage = (event: MessageEvent<ImportWorkerRequest>) => {
  void processRequest(event.data).then((response) => self.postMessage(response));
};

async function processRequest(request: ImportWorkerRequest): Promise<ImportWorkerResponse> {
  try {
    const files = request.mode === "zip" ? await collectZipFiles(request.files[0]) : collectImportFiles(request.files);
    return {
      id: request.id,
      ok: true,
      files,
      discovery: await discoverItemModelsWithFailures(files),
    };
  } catch (cause) {
    return {
      id: request.id,
      ok: false,
      error: cause instanceof Error ? cause.message : "Import could not be read.",
      issue:
        cause instanceof ItemImportError
          ? { code: cause.code, params: cause.params }
          : { code: "readFailed" as const, params: {} },
    };
  }
}

export {};
