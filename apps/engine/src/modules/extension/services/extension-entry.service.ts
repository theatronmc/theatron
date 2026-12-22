import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import {
  canonicalExtensionJson,
  extensionDigest,
  EXTENSION_LIMITS,
  validateExtensionEntryConfiguration,
  type ExtensionEntryPreflight,
  type SelectedExtensionEntry,
  extensionStandardSchema,
} from "@apeyron-engineering/shared-types/extensions";
import { ExtensionResourceValidationService } from "./extension-resource-validation.service.ts";
import { ServerExtensionDesiredRepository } from "engine/modules/extension/database/repositories/server-extension-desired.repository.ts";
import type { ValidateExtensionEntryDto } from "engine/modules/extension/dtos/validate-extension-entry.dto.ts";

@Injectable()
export class ExtensionEntryService {
  constructor(
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly resources: ExtensionResourceValidationService,
  ) {}

  catalog(serverId: string, expectedLockDigest?: string, cursor?: string) {
    if (cursor && !expectedLockDigest)
      throw new BadRequestException("Continuing the node catalog requires its selection digest");
    return this.desired.nodeCatalog(serverId, expectedLockDigest, cursor);
  }

  detail(serverId: string, expectedLockDigest: string, entryId: string): Promise<SelectedExtensionEntry> {
    if (entryId.length > 128 || !new RegExp(extensionStandardSchema.$defs.entry.properties.id.pattern).test(entryId))
      throw new BadRequestException("Invalid extension entry identity");
    return this.desired.selectedEntry(serverId, expectedLockDigest, entryId);
  }

  async validate(serverId: string, input: ValidateExtensionEntryDto): Promise<ExtensionEntryPreflight> {
    try {
      canonicalExtensionJson(input.configuration);
    } catch {
      throw new BadRequestException("Configuration exceeds the canonical extension JSON bounds");
    }
    const resolved = await this.desired.selectedEntry(serverId, input.expectedLockDigest, input.entryId);
    const { entry } = resolved;
    if (input.revision !== entry.revision) throw new ConflictException("Entry revision changed; reload its definition");
    const diagnostics = validateExtensionEntryConfiguration(entry, input.configuration);
    if (diagnostics.length === 0)
      diagnostics.push(...(await this.resources.validate(serverId, [{ entry, configuration: input.configuration }])));
    if (!entry.scopes.includes(input.scope) && diagnostics.length < EXTENSION_LIMITS.diagnostics)
      diagnostics.push({
        code: "extension.scope",
        path: "$.scope",
        message: "Entry does not support this execution scope",
      });
    // Reference providers read their own repositories outside the catalog transaction. Do
    // not return an old selection as current after those asynchronous reads complete.
    const current = await this.desired.selectedEntry(serverId, input.expectedLockDigest, input.entryId);
    if (current.generation !== resolved.generation)
      throw new ConflictException("Extension selection changed during validation");
    return {
      kind: "entry-configuration",
      valid: diagnostics.length === 0,
      diagnostics,
      identity: {
        generation: resolved.generation,
        lockDigest: resolved.lockDigest,
        target: resolved.target,
        releaseId: resolved.releaseId,
        manifestSha256: resolved.manifestSha256,
        artifactSha256: resolved.artifactSha256,
        entryId: entry.id,
        revision: entry.revision,
        entrySha256: extensionDigest(entry),
      },
    };
  }
}
