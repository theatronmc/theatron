import { Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { DataSource, In, Not } from "typeorm";
import type {
  PermissionDraft,
  PermissionMetaValue,
  PermissionRole,
  PermissionTrack,
} from "@apeyron-engineering/shared-types";
import { canonicalJson, decodePermissionMetaText } from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy";
import { PermissionBinding } from "engine/modules/permissions/database/entities/permission-binding.entity.ts";
import {
  PermissionOperation,
  type PermissionOperationKind,
} from "engine/modules/permissions/database/entities/permission-operation.entity.ts";
import { ServerPermissionPlayer } from "engine/modules/permissions/database/entities/server-permission-player.entity.ts";
import { ServerPermissionState } from "engine/modules/permissions/database/entities/server-permission-state.entity.ts";
import { validatePermissionDraft } from "engine/modules/permissions/domain/permission-draft.validator.ts";
import { DeploymentDelivery } from "engine/modules/authoring";
import { PermissionOperationRepository } from "./permission-operation.repository.ts";
import { ServerPermissionPlayerRepository } from "./server-permission-player.repository.ts";
import type { EntityManager } from "typeorm";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export class PermissionStructuralBusyError extends Error {}

@Injectable()
export class PermissionReconciliationRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenants: TenantContextService,
    private readonly operations: PermissionOperationRepository,
    private readonly players: ServerPermissionPlayerRepository,
  ) {}

  findOperation(id: string): Promise<PermissionOperation | null> {
    return this.operations.findOneBy({ id });
  }

  findActive(serverId: string): Promise<PermissionOperation | null> {
    return this.operations.findActive(serverId);
  }

  findActiveIn(manager: EntityManager, serverId: string): Promise<PermissionOperation | null> {
    return manager.findOne(PermissionOperation, {
      where: { tenantId: this.tenants.requireTenantId(), serverId, status: In(["waiting", "players"]) },
      order: { createdAt: "DESC" },
    });
  }

  async lockStructural(manager: EntityManager, serverId: string): Promise<void> {
    await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [serverId]);
  }

  async findVisible(serverId: string): Promise<PermissionOperation | null> {
    const active = await this.findActive(serverId);
    if (active) return active;
    const latest = await this.operations.findLatest(serverId);
    return latest?.status === "failed" ? latest : null;
  }

  findPlayer(serverId: string, minecraftUuid: string): Promise<ServerPermissionPlayer | null> {
    return this.players.findOneBy({ serverId, minecraftUuid });
  }

  async playersWithProviderRole(serverId: string, providerKey: string): Promise<number> {
    return this.players.countWithProviderRole(serverId, providerKey);
  }

  playerUuidsWithProviderRole(serverId: string, providerKey: string, limit: number, manager?: EntityManager) {
    return this.players.uuidsWithProviderRole(serverId, providerKey, limit, manager);
  }

  async applyAcknowledgedMembershipChange(
    serverId: string,
    minecraftUuid: string,
    removeProviderKey: string | null,
    addProviderKey: string | null,
  ): Promise<void> {
    const tenantId = this.tenants.requireTenantId();
    await this.dataSource.transaction(async (manager) => {
      const player = await manager.findOne(ServerPermissionPlayer, {
        where: { tenantId, serverId, minecraftUuid },
        lock: { mode: "pessimistic_write" },
      });
      const current = Array.isArray(player?.snapshot.directRoles)
        ? player.snapshot.directRoles.filter((value): value is string => typeof value === "string")
        : [];
      const roles = new Set(current);
      if (removeProviderKey) roles.delete(removeProviderKey);
      if (addProviderKey) roles.add(addProviderKey);
      const snapshot = {
        ...(player?.snapshot ?? { uuid: minecraftUuid }),
        directRoles: [...roles].sort(compareCodeUnits),
      };
      if (player) await manager.update(ServerPermissionPlayer, { id: player.id }, { snapshot });
      else
        await manager.upsert(
          ServerPermissionPlayer,
          {
            tenantId,
            serverId,
            minecraftUuid,
            lastKnownUsername: null,
            snapshot,
          },
          { conflictPaths: ["serverId", "minecraftUuid"], skipUpdateIfNoValuesChanged: true },
        );
    });
  }

  async establishManagedBindings(
    serverId: string,
    draft: PermissionDraft,
    expectedRevision: string | null,
  ): Promise<void> {
    const tenantId = this.tenants.requireTenantId();
    await this.dataSource.transaction(async (manager) => {
      for (const subject of [
        ...draft.roles.map((role) => ({ kind: "role" as const, id: role.id, providerKey: role.providerKey })),
        ...draft.tracks.map((track) => ({ kind: "track" as const, id: track.id, providerKey: track.providerKey })),
      ]) {
        // A role deleted and recreated under the same provider key leaves the old subject's row
        // holding that key; the provider group now belongs to the deployed subject.
        await manager.delete(PermissionBinding, {
          tenantId,
          serverId,
          subjectKind: subject.kind,
          providerKey: subject.providerKey,
          subjectId: Not(subject.id),
        });
        const existing = await manager.findOneBy(PermissionBinding, {
          tenantId,
          serverId,
          subjectKind: subject.kind,
          subjectId: subject.id,
        });
        if (existing) {
          await manager.update(
            PermissionBinding,
            { id: existing.id },
            {
              providerKey: subject.providerKey,
              ownership: "managed",
              expectedRevision,
            },
          );
        } else {
          await manager.save(
            PermissionBinding,
            manager.create(PermissionBinding, {
              tenantId,
              serverId,
              subjectKind: subject.kind,
              subjectId: subject.id,
              providerKey: subject.providerKey,
              ownership: "managed",
              expectedRevision,
            }),
          );
        }
      }
    });
  }

  async start(
    serverId: string,
    kind: PermissionOperationKind,
  ): Promise<{ operation: PermissionOperation; created: boolean }> {
    const tenantId = this.tenants.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      await this.lockStructural(manager, serverId);
      const active = await this.findActiveIn(manager, serverId);
      if (active) return { operation: active, created: false };
      const publishing = await manager.findOne(DeploymentDelivery, {
        where: { tenantId, serverId, status: In(["pending", "delivering", "staged", "delivered"]) },
        order: { requestedAt: "DESC" },
      });
      if (publishing) throw new PermissionStructuralBusyError("permission publication already in progress");
      const retryable = await manager.findOne(PermissionOperation, {
        where: { tenantId, serverId, kind, status: "failed" },
        order: { createdAt: "DESC" },
        lock: { mode: "pessimistic_write" },
      });
      if (retryable) {
        await manager.update(
          PermissionOperation,
          { id: retryable.id },
          {
            status: retryable.fingerprint ? "players" : "waiting",
            error: null,
          },
        );
        return {
          operation: { ...retryable, status: retryable.fingerprint ? "players" : "waiting", error: null },
          created: false,
        };
      }
      const operation = await manager.save(
        PermissionOperation,
        manager.create(PermissionOperation, {
          tenantId,
          serverId,
          kind,
          status: "waiting",
          actorUserId: this.tenants.getUserId(),
          processed: 0,
        }),
      );
      return { operation, created: true };
    });
  }

  async fail(id: string, reason: string): Promise<void> {
    await this.operations.update({ id }, { status: "failed", error: reason.slice(0, 500) });
  }

  async ingestStructural(input: {
    operationId: string;
    serverId: string;
    fingerprint: string;
    totalUsers: number;
    provider: Record<string, unknown>;
  }): Promise<void> {
    const tenantId = this.tenants.requireTenantId();
    await this.dataSource.transaction(async (manager) => {
      const operation = await manager.findOne(PermissionOperation, {
        where: { id: input.operationId, tenantId, serverId: input.serverId },
        lock: { mode: "pessimistic_write" },
      });
      if (!operation || operation.status !== "waiting") return;
      const state = await manager.findOneByOrFail(ServerPermissionState, { tenantId, serverId: input.serverId });
      const draft = await normalizeProviderDraft(manager, tenantId, input.serverId, input.provider, input.fingerprint);
      const reconciled =
        operation.kind === "import"
          ? { draft, conflicts: [] as Array<Record<string, unknown>> }
          : reconcile(state.baseline ?? state.draft, state.draft, draft);
      const sourceHash = createHash("sha256").update(canonicalJson(reconciled.draft)).digest("hex");
      await manager.update(ServerPermissionState, { id: state.id }, {
        draft: reconciled.draft,
        sourceHash,
        baseline: draft,
        providerFingerprint: input.fingerprint,
        observedProviderFingerprint: input.fingerprint,
        conflicts: reconciled.conflicts,
        repairRequired: operation.kind === "repair" && input.totalUsers === 0 ? false : state.repairRequired,
        importDecision: operation.kind === "import" ? "accepted" : state.importDecision,
        lockVersion: state.lockVersion + 1,
      } as never);
      await manager.update(
        PermissionOperation,
        { id: operation.id },
        {
          status: input.totalUsers === 0 ? "completed" : "players",
          total: input.totalUsers,
          fingerprint: input.fingerprint,
          cursor: null,
        },
      );
    });
  }

  async ingestUsers(input: {
    operationId: string;
    serverId: string;
    cursor: string | null;
    nextCursor: string | null;
    totalUsers: number;
    complete: boolean;
    users: Array<Record<string, unknown>>;
  }): Promise<void> {
    const tenantId = this.tenants.requireTenantId();
    await this.dataSource.transaction(async (manager) => {
      const operation = await manager.findOne(PermissionOperation, {
        where: { id: input.operationId, tenantId, serverId: input.serverId },
        lock: { mode: "pessimistic_write" },
      });
      if (!operation || operation.status === "failed" || operation.status === "completed") return;
      if (operation.status !== "players") return;
      if (operation.cursor !== input.cursor) {
        if (operation.cursor === input.nextCursor) return;
        throw new Error("permission user page cursor mismatch");
      }
      for (const user of input.users) {
        const minecraftUuid = requiredString(user.uuid, "uuid");
        const lastKnownUsername =
          typeof user.lastKnownUsername === "string" ? user.lastKnownUsername.slice(0, 32) : null;
        await manager.upsert(
          ServerPermissionPlayer,
          {
            tenantId,
            serverId: input.serverId,
            minecraftUuid,
            lastKnownUsername,
            snapshot: user,
          } as never,
          { conflictPaths: ["serverId", "minecraftUuid"], skipUpdateIfNoValuesChanged: true },
        );
      }
      await manager.update(
        PermissionOperation,
        { id: operation.id },
        {
          cursor: input.nextCursor,
          processed: Math.min(input.totalUsers, operation.processed + input.users.length),
          total: input.totalUsers,
          status: input.complete ? "completed" : "players",
        },
      );
      if (input.complete && operation.kind === "repair") {
        await manager.update(ServerPermissionState, { tenantId, serverId: input.serverId }, { repairRequired: false });
      }
    });
  }
}

async function normalizeProviderDraft(
  manager: EntityManager,
  tenantId: string,
  serverId: string,
  provider: Record<string, unknown>,
  fingerprint: string,
): Promise<PermissionDraft> {
  const rawRoles = objects(provider.roles);
  const rawTracks = objects(provider.tracks);
  const existing = await manager.findBy(PermissionBinding, { tenantId, serverId });
  const byProvider = new Map(existing.map((binding) => [`${binding.subjectKind}:${binding.providerKey}`, binding]));
  const roleIdByProvider = new Map<string, string>();
  for (const raw of rawRoles) {
    const key = requiredString(raw.providerKey, "role providerKey");
    let binding = byProvider.get(`role:${key}`);
    if (!binding) {
      binding = await manager.save(
        PermissionBinding,
        manager.create(PermissionBinding, {
          tenantId,
          serverId,
          subjectKind: "role",
          subjectId: `role-${randomUUID()}`,
          providerKey: key,
          ownership: "observed",
          expectedRevision: fingerprint,
        }),
      );
    } else await manager.update(PermissionBinding, { id: binding.id }, { expectedRevision: fingerprint });
    roleIdByProvider.set(key, binding.subjectId);
  }
  const roles: PermissionRole[] = rawRoles.map((raw) => {
    const key = requiredString(raw.providerKey, "role providerKey");
    const providerNodes = objects(raw.providerNodes);
    const knownTypes = new Set(["permission", "inheritance", "prefix", "suffix", "meta", "weight", "display_name"]);
    return {
      id: roleIdByProvider.get(key)!,
      providerKey: key,
      displayName: typeof raw.displayName === "string" ? raw.displayName : key,
      weight: Number.isInteger(raw.weight) ? (raw.weight as number) : null,
      parents: objects(raw.parents)
        .map((value) => {
          const roleId = roleIdByProvider.get(requiredString(value.group ?? value.roleId, "parent group"));
          return roleId
            ? { roleId, contexts: contexts(value.contexts), expiresAt: nullableString(value.expiresAt) }
            : null;
        })
        .filter((value): value is NonNullable<typeof value> => Boolean(value)),
      permissions: objects(raw.permissions).map((value) => ({
        node: requiredString(value.node ?? value.key, "permission"),
        value: typeof value.value === "boolean" ? value.value : true,
        contexts: contexts(value.contexts),
        expiresAt: nullableString(value.expiresAt),
      })),
      prefixes: objects(raw.prefixes).map((value) => providerMetaValue(value, "prefix")),
      suffixes: objects(raw.suffixes).map((value) => providerMetaValue(value, "suffix")),
      metadata: objects(raw.metadata).map((value) => ({
        key: requiredString(value.metaKey ?? value.key, "meta key"),
        value: requiredString(value.text ?? value.value, "meta value"),
        contexts: contexts(value.contexts),
        expiresAt: nullableString(value.expiresAt),
      })),
      unsupportedNodes: providerNodes
        .filter((value) => !knownTypes.has(String(value.type)))
        .map((value) => ({ type: String(value.type ?? "unknown"), payload: value })),
    };
  });
  const tracks: PermissionTrack[] = [];
  for (const raw of rawTracks) {
    const key = requiredString(raw.providerKey, "track providerKey");
    let binding = byProvider.get(`track:${key}`);
    if (!binding)
      binding = await manager.save(
        PermissionBinding,
        manager.create(PermissionBinding, {
          tenantId,
          serverId,
          subjectKind: "track",
          subjectId: `track-${randomUUID()}`,
          providerKey: key,
          ownership: "observed",
          expectedRevision: fingerprint,
        }),
      );
    tracks.push({
      id: binding.subjectId,
      providerKey: key,
      displayName: typeof raw.displayName === "string" ? raw.displayName : key,
      roleIds: values(raw.roleIds)
        .map((value) => roleIdByProvider.get(String(value)))
        .filter((value): value is string => Boolean(value)),
    });
  }
  const rawDefault = nullableString(provider.defaultRoleId);
  return validatePermissionDraft({
    roles,
    tracks,
    defaultRoleId: rawDefault ? (roleIdByProvider.get(rawDefault) ?? null) : null,
  });
}

function reconcile(baseline: PermissionDraft, local: PermissionDraft, remote: PermissionDraft) {
  const conflicts: Array<Record<string, unknown>> = [];
  const merge = <T extends { id: string }>(kind: "role" | "track", base: T[], draft: T[], provider: T[]): T[] => {
    const b = new Map(base.map((v) => [v.id, v]));
    const d = new Map(draft.map((v) => [v.id, v]));
    const p = new Map(provider.map((v) => [v.id, v]));
    const out: T[] = [];
    for (const id of [...new Set([...b.keys(), ...d.keys(), ...p.keys()])].sort(compareCodeUnits)) {
      const bv = b.get(id);
      const dv = d.get(id);
      const pv = p.get(id);
      if (same(dv, bv)) {
        if (pv) out.push(pv);
        continue;
      }
      if (same(pv, bv) || same(dv, pv)) {
        if (dv) out.push(dv);
        continue;
      }
      conflicts.push({ kind, id, baseline: bv ?? null, draft: dv ?? null, provider: pv ?? null });
      if (dv) out.push(dv);
    }
    return out;
  };
  const defaultRoleId = same(local.defaultRoleId, baseline.defaultRoleId)
    ? remote.defaultRoleId
    : same(remote.defaultRoleId, baseline.defaultRoleId) || same(local.defaultRoleId, remote.defaultRoleId)
      ? local.defaultRoleId
      : (conflicts.push({
          kind: "default-role",
          id: "default",
          baseline: baseline.defaultRoleId,
          draft: local.defaultRoleId,
          provider: remote.defaultRoleId,
        }),
        local.defaultRoleId);
  return {
    draft: {
      roles: merge("role", baseline.roles, local.roles, remote.roles),
      tracks: merge("track", baseline.tracks, local.tracks, remote.tracks),
      defaultRoleId,
    },
    conflicts,
  };
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(permissionSemanticValue(a)) === canonicalJson(permissionSemanticValue(b));
}

function permissionSemanticValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(permissionSemanticValue);
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const styledMeta = record.style && typeof record.style === "object" && Number.isInteger(record.priority);
  return Object.fromEntries(
    Object.entries(record)
      .filter(([key]) => !styledMeta || (key !== "source" && key !== "value"))
      .map(([key, entry]) => [key, permissionSemanticValue(entry)]),
  );
}
function values(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function objects(value: unknown): Array<Record<string, unknown>> {
  return values(value).filter(
    (v): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v),
  );
}
function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value) throw new Error(`invalid ${label}`);
  return value;
}
function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
function integer(value: unknown): number {
  if (!Number.isInteger(value)) throw new Error("invalid integer");
  return value as number;
}
function contexts(value: unknown): Array<{ key: string; value: string }> {
  return objects(value).map((item) => ({
    key: requiredString(item.key, "context key"),
    value: requiredString(item.value, "context value"),
  }));
}
function providerMetaValue(value: Record<string, unknown>, label: string): PermissionMetaValue {
  const raw = requiredString(value.text ?? value.value, label);
  const decoded = decodePermissionMetaText(raw);
  return {
    value: raw,
    ...(decoded.style ? { style: decoded.style } : {}),
    source: decoded.source,
    priority: integer(value.priority),
    contexts: contexts(value.contexts),
    expiresAt: nullableString(value.expiresAt),
  };
}
