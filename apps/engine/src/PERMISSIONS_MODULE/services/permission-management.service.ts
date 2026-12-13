import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
  canonicalJson,
  EMPTY_PERMISSION_DRAFT,
  type PermissionCatalogItemView,
} from "@apeyron-engineering/shared-types";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import type { ServerPermissionState } from "../database/entities/server-permission-state.entity.ts";
import { ServerPermissionStateRepository } from "../database/repositories/server-permission-state.repository.ts";
import type { SavePermissionDraftDto } from "../dtos/save-permission-draft.dto.ts";
import { validatePermissionDraft } from "../domain/permission-draft.validator.ts";
import {
  PermissionReconciliationRepository,
  PermissionStructuralBusyError,
} from "../database/repositories/permission-reconciliation.repository.ts";
import {
  DISPATCH_BUS,
  type DispatchBus,
} from "../../GATEWAY_MODULE/ports/session-registry.port.ts";
import { gatewayFrame } from "../../GATEWAY_MODULE/gateway.constants.ts";
import { AcquiredDeploymentRepository } from "../../AUTHORING_MODULE/database/repositories/acquired-deployment.repository.ts";
import { permissionDraftFromDeployment } from "../domain/active-permission-draft.ts";
import { resolvePermissionPresetCatalogue } from "../domain/permission-presets.ts";
import {
  normalizePermissionNode,
  permissionPresentationFor,
  presentPermissionCatalogItem,
} from "../domain/permission-node-presentations.ts";

const UNOBSERVED_REASON =
  "The server has not reported a permission provider yet.";

@Injectable()
export class PermissionManagementService {
  constructor(
    private readonly servers: ServerRepository,
    private readonly states: ServerPermissionStateRepository,
    private readonly reconciliation: PermissionReconciliationRepository,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
    private readonly deployments: AcquiredDeploymentRepository,
  ) {}

  async get(serverId: string) {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    return this.response(
      await this.states.findByServer(serverId),
      await this.reconciliation.findVisible(serverId),
    );
  }

  async setEnabled(serverId: string, enabled: boolean) {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const current = await this.states.findByServer(serverId);
    const state = await this.states.save({
      ...(current ? { id: current.id } : {}),
      serverId,
      enabled,
      providerState: current?.providerState ?? "absent",
      providerVersion: current?.providerVersion ?? null,
      apiVersion: current?.apiVersion ?? null,
      requiredApiVersion: current?.requiredApiVersion ?? "5.5",
      reason: current?.reason ?? UNOBSERVED_REASON,
    });
    return this.response(state);
  }

  async saveDraft(serverId: string, dto: SavePermissionDraftDto) {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const draft = validatePermissionDraft(dto.draft);
    const sourceHash = createHash("sha256")
      .update(canonicalJson(draft))
      .digest("hex");
    const current = await this.states.findByServer(serverId);
    if (!current) {
      if (dto.expectedLockVersion !== 0) throw staleDraft();
      return this.response(
        await this.states.save({
          serverId,
          enabled: true,
          providerState: "absent",
          requiredApiVersion: "5.5",
          reason: UNOBSERVED_REASON,
          draft,
          lockVersion: 1,
          sourceHash,
        }),
      );
    }
    for (const role of current.baseline?.roles ?? []) {
      const changed = draft.roles.find((candidate) => candidate.id === role.id);
      if (changed && changed.providerKey !== role.providerKey) {
        throw new UnprocessableEntityException(
          "A published or imported role provider key cannot be renamed; retire it and create a replacement.",
        );
      }
    }
    for (const track of current.baseline?.tracks ?? []) {
      const changed = draft.tracks.find(
        (candidate) => candidate.id === track.id,
      );
      if (changed && changed.providerKey !== track.providerKey) {
        throw new UnprocessableEntityException(
          "A published or imported track provider key cannot be renamed; create a replacement track.",
        );
      }
    }
    const affected = await this.states.updateDraft(
      serverId,
      dto.expectedLockVersion,
      draft,
      sourceHash,
    );
    if (affected === 0) throw staleDraft();
    return this.response((await this.states.findByServer(serverId))!);
  }

  async decideImport(serverId: string, decision: "accepted" | "declined") {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    if (!state)
      throw new ConflictException("Enable Permissions before choosing Import.");
    await this.states.update({ serverId }, { importDecision: decision });
    return this.get(serverId);
  }

  async startReconciliation(
    serverId: string,
    kind: "import" | "refresh" | "repair",
  ) {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    if (!state?.enabled)
      throw new ConflictException(
        "Permissions is not enabled for this server.",
      );
    if (
      !["provisioned_compatible", "operator_compatible"].includes(
        state.providerState,
      )
    ) {
      throw new UnprocessableEntityException(
        "A compatible permission provider is required.",
      );
    }
    if (kind === "import" && state.importDecision !== "accepted") {
      throw new ConflictException(
        "Accept the LuckPerms import before starting it.",
      );
    }
    if (kind === "refresh" && !state.baseline)
      throw new ConflictException(
        "Import or publish a baseline before Refresh.",
      );
    const publishing = await this.deployments.findLatestByDeliveryStatuses(
      serverId,
      ["pending", "delivering", "staged", "delivered"],
    );
    if (publishing)
      throw new ConflictException(
        "A server publication is already in progress.",
      );
    let started;
    try {
      started = await this.reconciliation.start(serverId, kind);
    } catch (error) {
      if (error instanceof PermissionStructuralBusyError)
        throw new ConflictException(
          "A server publication is already in progress.",
        );
      throw error;
    }
    const frame =
      started.operation.status === "players"
        ? gatewayFrame("permission.snapshot.next", {
            jobId: started.operation.id,
            cursor: started.operation.cursor,
            pageSize: 100,
          })
        : gatewayFrame("permission.snapshot.request", {
            jobId: started.operation.id,
            mode: started.operation.kind,
            pageSize: 100,
          });
    const delivered = await this.bus.publish(serverId, frame);
    if (!delivered)
      await this.reconciliation.fail(started.operation.id, "server-offline");
    else if (kind === "refresh") {
      await this.bus.publish(
        serverId,
        gatewayFrame("permission.catalog.request", { requestId: randomUUID() }),
      );
    }
    return {
      created: started.created,
      operation: await this.reconciliation.findOperation(started.operation.id),
    };
  }

  async operation(serverId: string, operationId: string) {
    await this.requireServer(serverId);
    const operation = await this.reconciliation.findOperation(operationId);
    if (!operation || operation.serverId !== serverId)
      throw new NotFoundException("Permission operation not found");
    return operation;
  }

  async player(serverId: string, minecraftUuid: string) {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    const player = await this.reconciliation.findPlayer(
      serverId,
      minecraftUuid,
    );
    const snapshot = player?.snapshot ?? {};
    const providerRoles = Array.isArray(snapshot.directRoles)
      ? snapshot.directRoles.map(String)
      : [];
    const activeDraft = state?.activeDeploymentId
      ? permissionDraftFromDeployment(
          await this.deployments.findById(state.activeDeploymentId),
        )
      : null;
    const directRoleIds =
      activeDraft?.roles
        .filter((role) => providerRoles.includes(role.providerKey))
        .map((role) => role.id) ?? [];
    return {
      managed: Boolean(state?.enabled && state.activeDeploymentId),
      readOnlyReason: !state?.enabled
        ? "permission-module-disabled"
        : !state.activeDeploymentId
          ? "permission-baseline-required"
          : state.repairRequired
            ? "permission-repair-required"
            : null,
      directRoleIds,
      directRoles: (activeDraft?.roles ?? [])
        .filter((role) => directRoleIds.includes(role.id))
        .map(({ id, displayName }) => ({ id, displayName })),
      availableRoles: (activeDraft?.roles ?? []).map(({ id, displayName }) => ({
        id,
        displayName,
      })),
      primaryGroup:
        typeof snapshot.primaryGroup === "string"
          ? snapshot.primaryGroup
          : null,
      tracks: (activeDraft?.tracks ?? []).map((track) => ({
        id: track.id,
        displayName: track.displayName,
        roles: track.roleIds
          .map((id) => activeDraft!.roles.find((role) => role.id === id))
          .filter((role): role is NonNullable<typeof role> => Boolean(role))
          .map(({ id, displayName }) => ({ id, displayName })),
        currentRoleId:
          track.roleIds.filter((id) => directRoleIds.includes(id)).length === 1
            ? track.roleIds.find((id) => directRoleIds.includes(id))!
            : null,
      })),
    };
  }

  async catalog(
    serverId: string,
    search = "",
    limit = 50,
    mode: "search" | "curated" = "search",
  ) {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    const entries = new Map<string, Record<string, unknown>>();
    for (const item of state?.catalog ?? []) {
      if (typeof item.node === "string")
        entries.set(normalizePermissionNode(item.node), item);
    }
    for (const role of state?.draft.roles ?? [])
      for (const grant of role.permissions) {
        const key = normalizePermissionNode(grant.node);
        if (!entries.has(key))
          entries.set(key, { node: grant.node, provenance: "configured" });
      }
    for (const node of ["theatron.admin", "theatron.staff"]) {
      entries.set(node, {
        node,
        provenance: "theatron-owned",
        description: "Permission managed by Theatron",
      });
    }
    const needle = normalizeCatalogSearchText(search);
    const items = [...entries.values()].map(presentPermissionCatalogItem);
    if (mode === "curated") {
      return {
        nonExhaustive: true,
        revision: state?.catalogRevision ?? null,
        items: items
          .filter((item) => item.presentation !== undefined)
          .sort((a, b) =>
            compareNormalizedNodes(
              normalizePermissionNode(a.node),
              normalizePermissionNode(b.node),
            ),
          ),
      };
    }
    const rankedItems = items
      .map((item) => ({ item, rank: catalogSearchRank(item, needle) }))
      .filter(
        (
          candidate,
        ): candidate is {
          item: PermissionCatalogItemView;
          rank: 0 | 1 | 2;
        } => candidate.rank !== null,
      );
    return {
      nonExhaustive: true,
      revision: state?.catalogRevision ?? null,
      items: rankedItems
        .sort((a, b) => {
          const aNode = normalizePermissionNode(a.item.node);
          const bNode = normalizePermissionNode(b.item.node);
          return a.rank - b.rank || compareNormalizedNodes(aNode, bNode);
        })
        .slice(0, Math.max(1, Math.min(limit, 100)))
        .map(({ item }) => item),
    };
  }

  async presets(serverId: string) {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    return resolvePermissionPresetCatalogue(
      state?.catalog ?? [],
      state?.catalogRevision ?? null,
    );
  }

  async retirementImpact(serverId: string, roleId: string) {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    const role = state?.draft.roles.find((entry) => entry.id === roleId);
    if (!state || !role)
      throw new NotFoundException("Permission role not found");
    return {
      role: { id: role.id, displayName: role.displayName },
      players: await this.reconciliation.playersWithProviderRole(
        serverId,
        role.providerKey,
      ),
      childRoles: state.draft.roles
        .filter((entry) =>
          entry.parents.some((parent) => parent.roleId === roleId),
        )
        .map(({ id, displayName }) => ({ id, displayName })),
      tracks: state.draft.tracks
        .filter((entry) => entry.roleIds.includes(roleId))
        .map(({ id, displayName }) => ({ id, displayName })),
      isDefault: state.draft.defaultRoleId === roleId,
    };
  }

  async retireRole(
    serverId: string,
    roleId: string,
    input: {
      expectedLockVersion: number;
      replacementRoleId?: string | null;
      remove: boolean;
    },
  ) {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    if (!state) throw new NotFoundException("Permission state not found");
    if (state.lockVersion !== input.expectedLockVersion) throw staleDraft();
    const role = state.draft.roles.find((entry) => entry.id === roleId);
    if (!role) throw new NotFoundException("Permission role not found");
    if (
      role.providerKey === "default" ||
      state.draft.defaultRoleId === roleId
    ) {
      throw new ConflictException(
        "Select another default role before retiring this role.",
      );
    }
    const replacement = input.replacementRoleId
      ? state.draft.roles.find((entry) => entry.id === input.replacementRoleId)
      : null;
    if (input.replacementRoleId && !replacement)
      throw new NotFoundException("Replacement role not found");
    if (!replacement && !input.remove)
      throw new ConflictException(
        "Choose a replacement or explicitly confirm removal.",
      );
    const replaceIds = (ids: string[]) => [
      ...new Set(
        ids.flatMap((id) =>
          id === roleId ? (replacement ? [replacement.id] : []) : [id],
        ),
      ),
    ];
    const draft = validatePermissionDraft({
      ...state.draft,
      roles: state.draft.roles
        .filter((entry) => entry.id !== roleId)
        .map((entry) => ({
          ...entry,
          parents: entry.parents.flatMap((parent) =>
            parent.roleId === roleId
              ? replacement && replacement.id !== entry.id
                ? [{ ...parent, roleId: replacement.id }]
                : []
              : [parent],
          ),
        })),
      tracks: state.draft.tracks.map((track) => ({
        ...track,
        roleIds: replaceIds(track.roleIds),
      })),
    });
    const sourceHash = createHash("sha256")
      .update(canonicalJson(draft))
      .digest("hex");
    const affected = await this.states.update(
      { serverId, lockVersion: input.expectedLockVersion },
      {
        draft,
        sourceHash,
        lockVersion: input.expectedLockVersion + 1,
        retirements: [
          ...state.retirements,
          {
            roleId,
            providerKey: role.providerKey,
            replacementRoleId: replacement?.id ?? null,
            replacementProviderKey: replacement?.providerKey ?? null,
            remove: input.remove,
          },
        ],
      } as never,
    );
    if (affected === 0) throw staleDraft();
    return this.get(serverId);
  }

  async resolveConflict(
    serverId: string,
    kind: string,
    id: string,
    input: { expectedLockVersion: number; choice: "draft" | "provider" },
  ) {
    await this.requireServer(serverId);
    const state = await this.states.findByServer(serverId);
    if (!state) throw new NotFoundException("Permission state not found");
    if (state.lockVersion !== input.expectedLockVersion) throw staleDraft();
    const conflict = state.conflicts.find(
      (entry) => entry.kind === kind && entry.id === id,
    );
    if (!conflict) throw new NotFoundException("Permission conflict not found");
    const candidate: unknown = structuredClone(state.draft);
    if (input.choice === "provider") {
      const draft = candidate as {
        roles: Array<{ id: string }>;
        tracks: Array<{ id: string }>;
        defaultRoleId: string | null;
      };
      if (kind === "role")
        draft.roles = replaceAlternative(draft.roles, id, conflict.provider);
      else if (kind === "track")
        draft.tracks = replaceAlternative(draft.tracks, id, conflict.provider);
      else if (kind === "default-role")
        draft.defaultRoleId =
          typeof conflict.provider === "string" ? conflict.provider : null;
    }
    const draft = validatePermissionDraft(candidate);
    const sourceHash = createHash("sha256")
      .update(canonicalJson(draft))
      .digest("hex");
    const affected = await this.states.update(
      { serverId, lockVersion: input.expectedLockVersion },
      {
        draft,
        sourceHash,
        lockVersion: input.expectedLockVersion + 1,
        conflicts: state.conflicts.filter((entry) => entry !== conflict),
      } as never,
    );
    if (affected === 0) throw staleDraft();
    return this.get(serverId);
  }

  private async requireServer(serverId: string): Promise<void> {
    if (!(await this.servers.findById(serverId)))
      throw new NotFoundException("Server not found");
  }

  private response(
    state: ServerPermissionState | null,
    operation:
      | import("../database/entities/permission-operation.entity.ts").PermissionOperation
      | null = null,
  ) {
    const permissionPresentations = [
      ...new Set(
        (state?.draft?.roles ?? []).flatMap((role) =>
          role.permissions.map((grant) => normalizePermissionNode(grant.node)),
        ),
      ),
    ]
      .map(permissionPresentationFor)
      .filter((presentation) => presentation !== null);

    return {
      enabled: state?.enabled ?? false,
      provider: {
        state: state?.providerState ?? "absent",
        providerVersion: state?.providerVersion ?? null,
        apiVersion: state?.apiVersion ?? null,
        requiredApiVersion: state?.requiredApiVersion ?? "5.5",
        reason: state ? state.reason : UNOBSERVED_REASON,
      },
      draft: state?.draft ?? structuredClone(EMPTY_PERMISSION_DRAFT),
      lockVersion: state?.lockVersion ?? 0,
      sourceHash: state?.sourceHash ?? null,
      providerFingerprint: state?.providerFingerprint ?? null,
      catalogRevision: state?.catalogRevision ?? null,
      activeDeploymentId: state?.activeDeploymentId ?? null,
      repairRequired: state?.repairRequired ?? false,
      importDecision: state?.importDecision ?? "unanswered",
      conflicts: state?.conflicts ?? [],
      retirements: state?.retirements ?? [],
      permissionPresentations,
      lockedRoleIds: state?.baseline?.roles.map((role) => role.id) ?? [],
      lockedTrackIds: state?.baseline?.tracks.map((track) => track.id) ?? [],
      operation,
    };
  }
}

function normalizeCatalogSearchText(value: string): string {
  return value.trim().toLocaleLowerCase("en-US");
}

function catalogSearchHaystack(item: PermissionCatalogItemView): string[] {
  return [
    item.node,
    item.description,
    item.presentation?.label,
    item.presentation?.summary,
    item.presentation?.category,
    ...(item.presentation?.searchTerms ?? []),
  ]
    .filter((value): value is string => typeof value === "string")
    .map(normalizeCatalogSearchText);
}

function catalogExactSearchValues(item: PermissionCatalogItemView): string[] {
  return [
    item.node,
    item.presentation?.label,
    ...(item.presentation?.searchTerms ?? []),
  ]
    .filter((value): value is string => typeof value === "string")
    .map(normalizeCatalogSearchText);
}

/** Exact values rank before prefixes, then substrings; callers discard null non-matches. */
function catalogSearchRank(
  item: PermissionCatalogItemView,
  needle: string,
): 0 | 1 | 2 | null {
  if (!needle) return 0;
  if (catalogExactSearchValues(item).includes(needle)) return 0;
  const haystack = catalogSearchHaystack(item);
  if (haystack.some((value) => value.startsWith(needle))) return 1;
  return haystack.some((value) => value.includes(needle)) ? 2 : null;
}

function compareNormalizedNodes(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function staleDraft(): ConflictException {
  return new ConflictException({
    code: "STALE_PERMISSION_DRAFT",
    message:
      "The permission Working Draft changed after it was opened. Reload and merge your changes.",
  });
}

function replaceAlternative<T extends { id: string }>(
  items: T[],
  id: string,
  alternative: unknown,
): T[] {
  const without = items.filter((item) => item.id !== id);
  if (
    !alternative ||
    typeof alternative !== "object" ||
    Array.isArray(alternative)
  )
    return without;
  return [...without, alternative as T];
}
