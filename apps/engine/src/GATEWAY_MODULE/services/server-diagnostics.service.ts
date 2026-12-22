import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  DIAGNOSTICS_MODULE_ID,
  SERVER_FILE_CHANGES_CAPABILITY,
  type DiagnosticsChange,
  type DiagnosticsFilesRequest,
  type DiagnosticsFilesResult,
  type DiagnosticsLogRequest,
  type DiagnosticsLogResult,
  type DiagnosticsView,
} from "@apeyron-engineering/shared-types";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { gatewayFrame } from "../gateway.constants.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DiagnosticsBackupsResult,
  type DiagnosticsChangePreviewResult,
  type DiagnosticsFileContentResult,
  type DiagnosticsRequestSlot,
  type DiagnosticsSlotState,
  type DispatchBus,
  type LinkSession,
  type SessionRegistry,
} from "../ports/session-registry.port.ts";

export interface DiagnosticsLogLimits {
  maxLines: number;
  maxBytes: number;
}

/** Hard ceiling on any Server Log Snapshot the engine asks for; the link parser drops larger replies. */
export const DIAGNOSTICS_LOG_MAX_LIMITS: DiagnosticsLogLimits = { maxLines: 500, maxBytes: 262_144 };
/** What the support page asks for (Sprint 173.1). */
export const DIAGNOSTICS_SUPPORT_LOG_LIMITS: DiagnosticsLogLimits = DIAGNOSTICS_LOG_MAX_LIMITS;
/** What an AI tool asks for: shorter, so a model's context stays focused (Sprint 173.2). */
export const DIAGNOSTICS_ASSISTANT_LOG_LIMITS: DiagnosticsLogLimits = { maxLines: 200, maxBytes: 65_536 };

export const DIAGNOSTICS_PATH_MAX_LENGTH = 512;
export const DIAGNOSTICS_CURSOR_MAX_LENGTH = 128;

/**
 * A folder the engine is willing to ask about: relative to the server root (`""` is the root),
 * no leading `/`, no `..` segment, no backslash or control character. The plugin kernel enforces
 * its own, stricter rules; this keeps an obviously hostile path from ever becoming a frame.
 */
export function isDiagnosticsPath(path: string): boolean {
  if (path.length > DIAGNOSTICS_PATH_MAX_LENGTH) return false;
  if (path.startsWith("/")) return false;
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    // C0 controls, DEL, C1 controls, backslash.
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) return false;
  }
  return !path.split("/").includes("..");
}

/** Text a Server File Change may carry: 256 KB of UTF-8, the plugin's own ceiling (ADR-0130). */
export const DIAGNOSTICS_CHANGE_CONTENT_MAX_BYTES = 262_144;
export const DIAGNOSTICS_CHANGE_MAX_REPLACEMENTS = 20;
export const DIAGNOSTICS_BACKUP_ID_MAX_LENGTH = 128;

/** A file, not the server root: a Diagnostics path that names something. */
function isDiagnosticsFilePath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && isDiagnosticsPath(path);
}

function requireFilePath(value: unknown, field: string): string {
  if (!isDiagnosticsFilePath(value)) throw new BadRequestException(`change.${field} must be a relative file path`);
  return value;
}

function requireSha256(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    throw new BadRequestException("change.expectedSha256 must be 64 lowercase hex characters");
  }
  return value;
}

function requireText(value: unknown, field: string, allowEmpty: boolean): string {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    throw new BadRequestException(`change.${field} must be ${allowEmpty ? "a string" : "a non-empty string"}`);
  }
  if (Buffer.byteLength(value, "utf8") > DIAGNOSTICS_CHANGE_CONTENT_MAX_BYTES) {
    throw new BadRequestException(`change.${field} must be at most ${DIAGNOSTICS_CHANGE_CONTENT_MAX_BYTES} bytes`);
  }
  return value;
}

/**
 * Validate an untrusted Server File Change and rebuild it with only its contract fields, in a fixed
 * key order, so the same change always serializes the same way. Throws 400 on anything else.
 */
export function parseDiagnosticsChange(raw: unknown): DiagnosticsChange {
  if (typeof raw !== "object" || raw === null) throw new BadRequestException("change must be an object");
  const change = raw as Record<string, unknown>;
  switch (change.op) {
    case "edit": {
      const { replacements } = change;
      if (
        !Array.isArray(replacements) ||
        replacements.length < 1 ||
        replacements.length > DIAGNOSTICS_CHANGE_MAX_REPLACEMENTS
      ) {
        throw new BadRequestException(
          `change.replacements must hold 1 to ${DIAGNOSTICS_CHANGE_MAX_REPLACEMENTS} replacements`,
        );
      }
      const parsed = replacements.map((replacement: unknown) => {
        if (typeof replacement !== "object" || replacement === null) {
          throw new BadRequestException("change.replacements must hold { find, replace } objects");
        }
        const { find, replace } = replacement as Record<string, unknown>;
        return {
          find: requireText(find, "replacements.find", false),
          replace: requireText(replace, "replacements.replace", true),
        };
      });
      const total = parsed.reduce(
        (bytes, { find, replace }) => bytes + Buffer.byteLength(find, "utf8") + Buffer.byteLength(replace, "utf8"),
        0,
      );
      if (total > DIAGNOSTICS_CHANGE_CONTENT_MAX_BYTES) {
        throw new BadRequestException(
          `change.replacements must total at most ${DIAGNOSTICS_CHANGE_CONTENT_MAX_BYTES} bytes`,
        );
      }
      return {
        op: "edit",
        path: requireFilePath(change.path, "path"),
        expectedSha256: requireSha256(change.expectedSha256),
        replacements: parsed,
      };
    }
    case "create":
      return {
        op: "create",
        path: requireFilePath(change.path, "path"),
        content: requireText(change.content, "content", true),
      };
    case "delete":
      return {
        op: "delete",
        path: requireFilePath(change.path, "path"),
        expectedSha256: requireSha256(change.expectedSha256),
      };
    case "move":
      return {
        op: "move",
        from: requireFilePath(change.from, "from"),
        to: requireFilePath(change.to, "to"),
        expectedSha256: requireSha256(change.expectedSha256),
      };
    case "restore": {
      const { backupId } = change;
      if (typeof backupId !== "string" || backupId.length < 1 || backupId.length > DIAGNOSTICS_BACKUP_ID_MAX_LENGTH) {
        throw new BadRequestException(`change.backupId must be 1 to ${DIAGNOSTICS_BACKUP_ID_MAX_LENGTH} characters`);
      }
      return { op: "restore", path: requireFilePath(change.path, "path"), backupId };
    }
    default:
      throw new BadRequestException("change.op must be one of edit, create, delete, move, restore");
  }
}

/**
 * Whether a live link can take a Server File Change (ADR-0130): online, the Diagnostics Module
 * loaded, and the kernel declaring {@link SERVER_FILE_CHANGES_CAPABILITY} in its hello.
 */
export function serverFileChangesAvailability(
  session: LinkSession | null,
): "available" | "offline" | "module_missing" | "unsupported" {
  if (!session) return "offline";
  if (session.moduleHealth?.loaded.includes(DIAGNOSTICS_MODULE_ID) !== true) return "module_missing";
  if (session.runtimeCapabilities?.includes(SERVER_FILE_CHANGES_CAPABILITY) !== true) return "unsupported";
  return "available";
}

type ServiceState = DiagnosticsSlotState | { status: "offline" } | { status: "module_missing" };

/**
 * The Diagnostics Module reads: Server Log Snapshot and Server File Listing (ADR-0129), shared by
 * the tenant support routes and the MCP/Quentin tools; and the Server File Change reads — masked
 * file content, backup list, change preview (ADR-0130) — which also need the kernel capability.
 *
 * Call inside a tenant frame: the server lookup is on the tenant seam, so a foreign server is
 * 404. Every call is request-and-read: the first call for a `requestId` publishes the request
 * frame, later calls with the same id only read the held state. Nothing is persisted.
 */
@Injectable()
export class ServerDiagnosticsService {
  constructor(
    private readonly servers: ServerRepository,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  async readLog(
    serverId: string,
    requestId: string,
    limits: DiagnosticsLogLimits,
  ): Promise<DiagnosticsView<DiagnosticsLogResult>> {
    const request: DiagnosticsLogRequest = {
      requestId,
      maxLines: clampLimit(limits.maxLines, DIAGNOSTICS_LOG_MAX_LIMITS.maxLines),
      maxBytes: clampLimit(limits.maxBytes, DIAGNOSTICS_LOG_MAX_LIMITS.maxBytes),
    };
    const state = await this.run(serverId, { kind: "log", request });
    if (state.status !== "ready") return state;
    if (state.kind !== "log") return { status: "unavailable", reason: "failed" };
    return { status: "ready", result: state.result };
  }

  async listFiles(
    serverId: string,
    requestId: string,
    path: string,
    cursor?: string,
  ): Promise<DiagnosticsView<DiagnosticsFilesResult>> {
    if (!isDiagnosticsPath(path)) throw new BadRequestException("Invalid diagnostics path");
    if (cursor !== undefined && (cursor.length < 1 || cursor.length > DIAGNOSTICS_CURSOR_MAX_LENGTH)) {
      throw new BadRequestException("Invalid diagnostics cursor");
    }
    const request: DiagnosticsFilesRequest = { requestId, path, ...(cursor ? { cursor } : {}) };
    const state = await this.run(serverId, { kind: "files", request });
    if (state.status !== "ready") return state;
    if (state.kind !== "files") return { status: "unavailable", reason: "failed" };
    return { status: "ready", result: state.result };
  }

  /** One text file with secrets masked on the server (ADR-0130). */
  async readFileContent(
    serverId: string,
    requestId: string,
    path: string,
  ): Promise<DiagnosticsView<DiagnosticsFileContentResult>> {
    if (!isDiagnosticsFilePath(path)) throw new BadRequestException("Invalid diagnostics path");
    const state = await this.run(serverId, { kind: "file", request: { requestId, path } });
    if (state.status !== "ready") return state;
    if (state.kind !== "file") return { status: "unavailable", reason: "failed" };
    return { status: "ready", result: state.result };
  }

  /** The Server File Backups the module keeps for one path (ADR-0130). */
  async listBackups(
    serverId: string,
    requestId: string,
    path: string,
  ): Promise<DiagnosticsView<DiagnosticsBackupsResult>> {
    if (!isDiagnosticsFilePath(path)) throw new BadRequestException("Invalid diagnostics path");
    const state = await this.run(serverId, { kind: "backups", request: { requestId, path } });
    if (state.status !== "ready") return state;
    if (state.kind !== "backups") return { status: "unavailable", reason: "failed" };
    return { status: "ready", result: state.result };
  }

  /** The plugin's dry run of one Server File Change, for its approval card (ADR-0130). */
  async previewChange(
    serverId: string,
    requestId: string,
    change: unknown,
  ): Promise<DiagnosticsView<DiagnosticsChangePreviewResult>> {
    const request = { requestId, change: parseDiagnosticsChange(change) };
    const state = await this.run(serverId, { kind: "preview", request });
    if (state.status !== "ready") return state;
    if (state.kind !== "preview") return { status: "unavailable", reason: "failed" };
    return { status: "ready", result: state.result };
  }

  private async run(serverId: string, slot: DiagnosticsRequestSlot): Promise<ServiceState> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");

    const session = await this.registry.get(serverId);
    if (!session) return { status: "offline" };
    const availability = serverFileChangesAvailability(session);
    // An older plugin, or a Diagnostics Module that refused to enable: nothing would answer. The
    // file-change reads also need a kernel that declares the capability.
    if (availability === "module_missing") return { status: "module_missing" };
    if (availability === "unsupported" && FILE_CHANGE_SLOTS.has(slot.kind)) return { status: "module_missing" };

    const registration = await this.registry.requestDiagnostics(serverId, session.connectionId, slot);
    if (registration === "full") return { status: "unavailable", reason: "busy" };
    if (registration === "rejected") return { status: "unavailable", reason: "failed" };
    if (registration === "created") {
      const delivered = await this.bus.publish(serverId, requestFrame(slot));
      if (!delivered) {
        await this.registry.setDiagnosticsUnavailable(serverId, session.connectionId, {
          requestId: slot.request.requestId,
          reason: "failed",
        });
      }
    }
    const state = await this.registry.getDiagnostics(serverId, session.connectionId, slot.request.requestId);
    return state ?? { status: "unavailable", reason: "failed" };
  }
}

const FILE_CHANGE_SLOTS: ReadonlySet<DiagnosticsRequestSlot["kind"]> = new Set(["file", "backups", "preview"]);

function requestFrame(slot: DiagnosticsRequestSlot) {
  switch (slot.kind) {
    case "log":
      return gatewayFrame("diagnostics.log.request", slot.request);
    case "files":
      return gatewayFrame("diagnostics.files.request", slot.request);
    case "file":
      return gatewayFrame("diagnostics.file.request", slot.request);
    case "backups":
      return gatewayFrame("diagnostics.backups.request", slot.request);
    case "preview":
      return gatewayFrame("diagnostics.change.preview.request", slot.request);
  }
}

function clampLimit(value: number, max: number): number {
  if (!Number.isFinite(value)) return max;
  return Math.min(max, Math.max(1, Math.floor(value)));
}
