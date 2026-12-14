import { resolveServerModulePlan } from "../domain/server-module-plan.ts";
import type { ExtensionContractPin } from "@apeyron-engineering/shared-types/extensions";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import semver from "semver";
import { EventEmitter2 } from "@nestjs/event-emitter";
import {
  canonicalJson,
  GATEWAY_PROTOCOL_VERSION,
  EXTENSION_GRAPH_RUNTIME_CAPABILITY,
  RESOURCE_PACK_EXACT_TARGETS,
  PLUGIN_RELEASE_CERTIFICATION_GATES,
  pluginReleaseCertificationSubjectJson,
  type LinkPluginUpdate,
  type PluginDependency,
  type PluginModuleRelease,
  type LatestPluginRelease,
  type PluginReleaseDownload,
  type PluginReleaseQuery,
  type PluginTargetDownload,
  type PluginVersionDownload,
  type PluginReleaseArtifact,
  type PluginReleaseResolved,
  type PluginReleaseSummary,
  type PluginReleaseTargetInput,
  type PluginUpdateNotice,
  type PublishPluginReleaseInput,
  type ReleaseChannel,
  type ServerPluginState,
  type ResourcePackExactTarget,
  type PluginModulePackContribution,
} from "@apeyron-engineering/shared-types";
import { DEFAULT_LIMIT, type PagedResult } from "../dtos/list-query.dto.ts";
import { PluginRelease } from "../database/entities/plugin-release.entity.ts";
import { PluginReleaseTarget } from "../database/entities/plugin-release-target.entity.ts";
import { PluginReleaseRepository } from "../database/repositories/plugin-release.repository.ts";
import { ServerRepository } from "../database/repositories/server.repository.ts";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import { checkoutProviderPins } from "./checkout-provider-pins.ts";
import { BedrockPlanService, kernelSupportsBedrock, laneOf, type BedrockServerInput } from "./bedrock-plan.service.ts";
import {
  PLUGIN_RELEASE_PUBLISHED,
  type PluginReleasePublishedEvent,
} from "../events/plugin-release.events.ts";

/** What a server's pack build is bound to: its lane, its module plan and the Bedrock Pack it needs. */
export interface ResourcePackPlan {
  exactTarget: ResourcePackExactTarget;
  modulePlanHash: string;
  contributions: PluginModulePackContribution[];
  /** The plan carries Bedrock Support: the build also produces a Bedrock Pack (ADR-0152). */
  bedrock: boolean;
}

/**
 * The plugin release catalog's read/write logic (ADR-0038, sprint 19).
 *
 * The catalog is platform-global, so nothing here scopes to a tenant. The ONE tenant-scoped
 * hop is `resolveServerPluginState`, which reads the caller's own `servers` row through the
 * tenant-scoped `ServerRepository` (a foreign id resolves to `null` → the controller 404s).
 *
 * SemVer ordering lives here, not in SQL: `ORDER BY version` sorts `0.3.10` before `0.3.9`.
 * The repository returns SQL-filtered candidates and this service sorts them with `semver`.
 */
@Injectable()
export class PluginReleaseService {
  private static readonly MAX_CERTIFICATION_MANIFEST_BYTES = 1024 * 1024;
  private readonly logger = new Logger(PluginReleaseService.name);

  constructor(
    private readonly releases: PluginReleaseRepository,
    private readonly servers: ServerRepository,
    private readonly s3: S3Service,
    private readonly events: EventEmitter2,
    private readonly bedrockPlans: BedrockPlanService,
  ) {}

  /**
   * The CI publish seam. Idempotent upsert on `(version, channel)`:
   *  - a first publish inserts;
   *  - re-publishing the SAME `(version, channel)` with the SAME complete payload is a true no-op
   *    apart from reactivating identical withdrawn targets; target artifacts and metadata are immutable;
   *  - changing any immutable field is a `409` — a published artifact set cannot be silently
   *    swapped or partially rewritten (ADR-0014, ADR-0019).
   */
  async publish(
    input: PublishPluginReleaseInput,
  ): Promise<PluginReleaseSummary> {
    this.validatePackContributions(input.targets);
    if (input.maxProtocol < input.minProtocol) {
      throw new BadRequestException(
        `maxProtocol (${input.maxProtocol}) must be >= minProtocol (${input.minProtocol}); ` +
          "an inverted window would publish but never resolve for any server.",
      );
    }
    const minecraftVersions = input.targets.map(
      (target) => target.minecraftVersion,
    );
    if (new Set(minecraftVersions).size !== minecraftVersions.length) {
      throw new BadRequestException(
        "A logical release cannot publish the same Minecraft target twice",
      );
    }
    const targetNames = input.targets.map((target) => target.target);
    if (new Set(targetNames).size !== targetNames.length) {
      throw new BadRequestException(
        "A logical release cannot publish the same target identity twice",
      );
    }
    for (const target of input.targets) {
      if (target.target !== `paper-${target.minecraftVersion}`) {
        throw new BadRequestException(
          `Target ${target.target} disagrees with Minecraft descriptor ${target.minecraftVersion}`,
        );
      }
    }
    await Promise.all(
      input.targets.map((target) =>
        this.verifyCertificationManifest(input, target),
      ),
    );

    const existing = await this.releases.findByVersionChannel(
      input.version,
      input.channel,
    );
    if (existing) return this.handleRepublish(input, existing);

    const row = new PluginRelease();
    row.version = input.version;
    row.channel = input.channel;
    row.minProtocol = input.minProtocol;
    row.maxProtocol = input.maxProtocol;
    row.changelog = input.changelog ?? null;
    row.featured = input.featured ?? false;
    row.mandatory = input.mandatory ?? false;
    row.releasedAt = new Date();

    const targets = input.targets.map((inputTarget) => {
      const target = new PluginReleaseTarget();
      target.target = inputTarget.target;
      target.minecraftVersion = inputTarget.minecraftVersion;
      target.requiredJavaVersion = inputTarget.requiredJavaVersion;
      target.paperApiCoordinate = inputTarget.paperApiCoordinate;
      target.paperBuild = inputTarget.paperBuild;
      target.paperServerSha256 = inputTarget.paperServerSha256;
      target.sourceCommit = inputTarget.sourceCommit;
      target.jvmSourceSha256 = inputTarget.jvmSourceSha256;
      target.kernelKey = inputTarget.kernel.key;
      target.kernelSha256 = inputTarget.kernel.sha256;
      target.kernelSize = String(inputTarget.kernel.size);
      target.certificationManifestKey = inputTarget.certificationManifest.key;
      target.certificationManifestSha256 =
        inputTarget.certificationManifest.sha256;
      target.certificationKind = inputTarget.certification.kind;
      target.certificationGates = inputTarget.certification.gates;
      target.certifiedAt = inputTarget.certification.certifiedAt
        ? new Date(inputTarget.certification.certifiedAt)
        : null;
      target.artifacts = inputTarget.artifacts;
      target.packContributions = inputTarget.packContributions ?? [];
      target.withdrawnAt = null;
      return target;
    });
    const result = await this.releases.insertAtomic(row, targets);
    if (!result.inserted) return this.handleRepublish(input, result.release);
    const saved = result.release;
    this.logger.log(
      `Published plugin release ${saved.version} (${saved.channel})`,
    );
    this.emitPublished(saved);
    return this.toSummary(saved);
  }

  /**
   * Announce a live release so GATEWAY can push `plugin.update` to the eligible connected
   * servers (ADR-0039). Fire-and-forget, not awaited: a publish must not block on delivery, and
   * a server the push misses still catches the build on its next `link.ready`. The listener owns
   * the per-server targeting (MC + protocol + semver-newer) — this only states the fact.
   */
  private emitPublished(row: PluginRelease): void {
    this.events.emit(PLUGIN_RELEASE_PUBLISHED, {
      version: row.version,
      channel: row.channel,
      minecraftVersions: row.targets
        .filter((target) => target.withdrawnAt == null)
        .map((target) => target.minecraftVersion),
    } satisfies PluginReleasePublishedEvent);
  }

  /**
   * Withdraw a release: drops it from resolution and customer listings, leaves the S3 object
   * in place (in-flight downloads survive), burns the version number. Not a delete.
   */
  async withdrawTarget(id: string): Promise<PluginReleaseSummary> {
    const target = await this.releases.findTargetById(id);
    if (!target) throw new NotFoundException("Plugin release target not found");
    target.withdrawnAt = new Date();
    await this.releases.saveTarget(target);
    const release = await this.releases.findByVersionChannel(
      target.release.version,
      target.release.channel,
    );
    if (!release) throw new NotFoundException("Plugin release not found");
    this.logger.warn(`Withdrew plugin release target ${target.target}`);
    return this.toSummary(release);
  }

  /** The operator listing — includes withdrawn targets and prereleases, newest-first, paged. */
  async listAll(
    limit: number,
    offset: number,
  ): Promise<PagedResult<PluginReleaseSummary>> {
    const [rows, total] = await this.releases.findAllPaged(limit, offset);
    return { data: rows.map((r) => this.toSummary(r)), total, limit, offset };
  }

  /**
   * The flat build catalog (the desktop launcher's source): every LIVE build across all channels, newest-first by SemVer, each with
   * its public jar url + digest. `[]` on an empty catalog. A user grabs the plugin here before ever
   * creating a server, so it is the download surface — hence the urls the summary omits.
   */
  async listDownloads(): Promise<PluginReleaseDownload[]> {
    const rows = await this.releases.findLiveTargets();
    // Newest-first, prerelease below its release (rcompare), across channels — the channel badge on
    // the page distinguishes them; the ordering answer to "which is newest" is version, not channel.
    const sorted = [...rows].sort((a, b) => {
      const versionOrder = semver.rcompare(
        a.release.version,
        b.release.version,
      );
      return (
        versionOrder || a.minecraftVersion.localeCompare(b.minecraftVersion)
      );
    });
    return sorted.map((target) => ({
      ...this.toTargetDownload(target),
      certificationKind: target.certificationKind,
      version: target.release.version,
      channel: target.release.channel,
      changelog: target.release.changelog ?? null,
      featured: target.release.featured,
      mandatory: target.release.mandatory,
      releasedAt: target.release.releasedAt.toISOString(),
    }));
  }

  /**
   * The fleet download page's version table: every version with a LIVE build, newest SemVer first
   * across channels (the page shows a channel badge). The repository filters, orders and pages.
   */
  async listVersions({
    search,
    channel,
    limit = DEFAULT_LIMIT,
    offset = 0,
  }: PluginReleaseQuery): Promise<PagedResult<PluginVersionDownload>> {
    const fragment = search?.trim().replace(/^v/i, "") || undefined;
    const { releases, total } = await this.releases.liveVersionPage({ search: fragment, channel, limit, offset });
    return { data: releases.map((release) => this.toVersionDownload(release)), total, limit, offset };
  }

  /** The download page's hero: the newest `release`-channel version, never a beta or alpha. */
  async latestDownload(): Promise<LatestPluginRelease> {
    const { releases } = await this.releases.liveVersionPage({ channel: "release", limit: 1, offset: 0 });
    return { newest: releases[0] ? this.toVersionDownload(releases[0]) : null };
  }

  /** A version with its live builds, newest Minecraft first — the picker's default is the first. */
  private toVersionDownload(release: PluginRelease): PluginVersionDownload {
    return {
      version: release.version,
      channel: release.channel,
      changelog: release.changelog ?? null,
      featured: release.featured,
      mandatory: release.mandatory,
      releasedAt: release.releasedAt.toISOString(),
      targets: release.targets
        .filter((target) => !target.withdrawnAt)
        .sort((a, b) => b.minecraftVersion.localeCompare(a.minecraftVersion, undefined, { numeric: true }))
        .map((target) => this.toTargetDownload(target)),
    };
  }

  /** One build's public download — shared by the flat catalog and the version table. */
  private toTargetDownload(target: PluginReleaseTarget): PluginTargetDownload {
    const paperBuild = Number(target.paperBuild);
    return {
      targetId: target.id,
      target: target.target,
      minecraftVersion: target.minecraftVersion,
      requiredJavaVersion: target.requiredJavaVersion,
      paperBuild: Number.isSafeInteger(paperBuild) && paperBuild > 0 ? paperBuild : null,
      paperServerSha256: target.paperServerSha256 ?? null,
      jarUrl: this.s3.getPublicUrl(target.kernelKey),
      jarSha256: target.kernelSha256,
      jarSize: Number(target.kernelSize),
    };
  }

  /**
   * The create-server select's data source: the distinct MC versions supported by LIVE
   * `release`-channel builds, newest-MC-first. `[]` on an empty catalog (the web select then
   * degrades to hidden/optional rather than blocking creation).
   */
  async listReleaseMinecraftVersions(): Promise<string[]> {
    const versions = await this.releases.findReleaseMinecraftVersions();
    return this.sortMinecraftVersionsDesc(versions);
  }

  launcherTargets() {
    return this.releases.launcherTargets();
  }

  async fleetHealth() {
    const fleet = await this.releases.fleetHealth();
    return {
      ...fleet,
      outdatedRate:
        fleet.knownFleet === 0
          ? null
          : (fleet.outdated / fleet.knownFleet) * 100,
    };
  }

  /**
   * The newest SemVer-compatible build for a given MC version + channel + protocol, or `null`
   * when nothing matches (an unsupported MC version is `null`, not an error — no existence
   * oracle). Used by the per-server state below and, in sprint 20, by link resolution.
   */
  async resolveLatestCompatible(params: {
    minecraftVersion: string;
    channel: ReleaseChannel;
    protocol: number;
  }): Promise<PluginReleaseResolved | null> {
    const top = await this.resolveTopTarget(params);
    return top ? this.toResolved(top) : null;
  }

  /**
   * The per-server read model. Resolves the `release` channel against
   * `reported ?? declared` — so a server that has never linked still resolves against the
   * version the operator chose at create time. Populates `latestDownload` for the license
   * dialog's button. Throws `NotFound` on an unknown / cross-tenant id (the repository read
   * is tenant-scoped, so a foreign id is `null` here → 404, never 403).
   */
  async resolveServerPluginState(serverId: string): Promise<ServerPluginState> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");

    const reported = server.minecraftVersion ?? null;
    const declared = server.declaredMinecraftVersion ?? null;
    const mc = reported ?? declared;
    const installedVersion = server.pluginVersion ?? null;
    const installedTarget = server.pluginTarget ?? null;

    const base: ServerPluginState = {
      installedVersion,
      installedTarget,
      installedMinecraftVersion: reported,
      declaredMinecraftVersion: declared,
      latest: null,
      latestDownload: null,
      updateAvailable: false,
      mandatory: false,
    };
    if (!mc) return base;

    const top = await this.resolveTopTarget({
      minecraftVersion: mc,
      channel: "release",
      protocol: GATEWAY_PROTOCOL_VERSION,
    });
    if (!top) return base;

    const updateAvailable =
      installedVersion !== null &&
      semver.valid(top.release.version) !== null &&
      semver.valid(installedVersion) !== null &&
      (semver.gt(top.release.version, installedVersion) ||
        (semver.eq(top.release.version, installedVersion) &&
          installedTarget !== top.target));

    return {
      ...base,
      latest: this.toSummary(top.release),
      latestDownload: {
        version: top.release.version,
        target: top.target,
        jarUrl: this.s3.getPublicUrl(top.kernelKey),
        jarSha256: top.kernelSha256,
      },
      updateAvailable,
      mandatory: updateAvailable && top.release.mandatory,
    };
  }

  // ---- internals ------------------------------------------------------------

  private async resolveTopTarget(params: {
    minecraftVersion: string;
    channel: ReleaseChannel;
    protocol: number;
  }): Promise<PluginReleaseTarget | null> {
    const candidates = await this.releases.findCompatibleCandidates(params);
    if (candidates.length === 0) return null;
    // Newest first. `semver.rcompare` treats a prerelease (`0.2.0-beta.1`) as lower than its
    // release (`0.2.0`), which is exactly the ordering we want within a channel.
    const sorted = [...candidates].sort((a, b) =>
      semver.rcompare(a.release.version, b.release.version),
    );
    return sorted[0];
  }

  private sortMinecraftVersionsDesc(versions: string[]): string[] {
    // MC versions are `major.minor.patch`-ish and SemVer-coercible; `semver.coerce` turns
    // `1.21` into `1.21.0` so the sort is stable across two- and three-part versions.
    return [...versions].sort((a, b) => {
      const ca = semver.coerce(a);
      const cb = semver.coerce(b);
      if (ca && cb) return semver.rcompare(ca, cb);
      return b.localeCompare(a);
    });
  }

  /**
   * The additive `link.ready` payload for a server (sprint 20, ADR-0039) — and the identical
   * payload the publish push carries. Resolves the newest compatible build in the installed
   * kernel's channel (`alpha`, `beta`, or stable `release`) for the server's Minecraft version +
   * protocol, then describes it: `pluginUpdate.available` is the
   * semver comparison against the installed version, and `dependencies` are the pins for this
   * MC. Returns `{}` (both fields omitted) when nothing resolves — an unsupported MC version, so
   * the plugin stays silent. Never throws for a missing installed version — `available` simply
   * reads `false`.
   */
  async resolveLinkPayload(params: {
    minecraftVersion: string | null | undefined;
    installedPluginVersion: string | null | undefined;
    installedTarget?: string | null;
    protocol: number;
    requiredCapabilities?: string[];
    requiredExtensionContracts?: ExtensionContractPin[];
    /**
     * The server's Bedrock input (ADR-0147 §3). Every caller that resolves a plan for a real server
     * passes it: two paths disagreeing on it would disagree on the plan hash.
     */
    bedrock?: BedrockServerInput;
  }): Promise<PluginUpdateNotice> {
    const mc = params.minecraftVersion;
    if (!mc) return {};
    const channel = this.releaseChannelOf(params.installedPluginVersion);
    const top = await this.resolveTopTarget({
      minecraftVersion: mc,
      channel,
      protocol: params.protocol,
    });
    if (!top) return {};

    const installed = params.installedPluginVersion ?? null;
    const available =
      installed !== null &&
      semver.valid(top.release.version) !== null &&
      semver.valid(installed) !== null &&
      (semver.gt(top.release.version, installed) ||
        (semver.eq(top.release.version, installed) &&
          params.installedTarget !== top.target));

    const pluginUpdate: LinkPluginUpdate = {
      targetId: top.id,
      target: top.target,
      minecraftVersion: top.minecraftVersion,
      available,
      latestVersion: top.release.version,
      mandatory: available && top.release.mandatory,
      jarUrl: this.s3.getPublicUrl(top.kernelKey),
      jarSha256: top.kernelSha256,
      changelog: top.release.changelog ?? null,
    };
    const artifacts = this.withPackContributions(top);
    const bedrock = await this.bedrockPlans.resolve(
      params.bedrock,
      top.target,
      kernelSupportsBedrock(installed),
    );
    const modulePlan = resolveServerModulePlan(
      artifacts,
      params.requiredCapabilities ?? [],
      params.requiredExtensionContracts ?? [],
      bedrock.input,
    );
    if (modulePlan.state === "conflict") {
      return { pluginUpdate, modulePlan, bedrock: bedrock.status };
    }
    const selected = [...modulePlan.dependencies, ...modulePlan.modules];
    return {
      pluginUpdate,
      dependencies: selected
        .filter(
          (artifact): artifact is PluginDependency =>
            artifact.kind !== "module",
        )
        .map((artifact) => ({ ...artifact, kind: "plugin" })),
      modules: selected.filter(
        (artifact): artifact is PluginModuleRelease =>
          artifact.kind === "module",
      ),
      modulePlan,
      bedrock: bedrock.status,
    };
  }

  /**
   * A manually installed prerelease follows its own catalog channel on reconnect, so an alpha
   * kernel can provision the alpha module/provider set without exposing it to stable servers.
   * Unknown or malformed versions fail closed onto the release channel.
   */
  private releaseChannelOf(version: string | null | undefined): ReleaseChannel {
    if (!version || semver.valid(version) === null) return "release";
    const label = semver.prerelease(version)?.[0];
    if (label === "alpha" || label === "beta") return label;
    return "release";
  }

  private toResolved(target: PluginReleaseTarget): PluginReleaseResolved {
    const contributionByModule = new Map(
      (target.packContributions ?? []).map((contribution) => [
        `${contribution.moduleId}@${contribution.moduleVersion}`,
        contribution,
      ]),
    );
    return {
      targetId: target.id,
      target: target.target,
      minecraftVersion: target.minecraftVersion,
      requiredJavaVersion: target.requiredJavaVersion,
      version: target.release.version,
      channel: target.release.channel,
      jarUrl: this.s3.getPublicUrl(target.kernelKey),
      jarSha256: target.kernelSha256,
      jarSize: Number(target.kernelSize),
      changelog: target.release.changelog ?? null,
      mandatory: target.release.mandatory,
      dependencies: target.artifacts
        .filter(
          (artifact): artifact is PluginDependency =>
            artifact.kind !== "module",
        )
        .map((artifact) => ({ ...artifact, kind: "plugin" })),
      modules: target.artifacts
        .filter(
          (artifact): artifact is PluginModuleRelease =>
            artifact.kind === "module",
        )
        .map((module) => ({
          ...module,
          ...(contributionByModule.has(`${module.id}@${module.version}`)
            ? {
                packContribution: contributionByModule.get(
                  `${module.id}@${module.version}`,
                )!,
              }
            : {}),
        })),
    };
  }

  async resolveResourcePackPlan(
    serverId: string,
    requiredCapabilities: string[],
    requiredExtensionContracts: ExtensionContractPin[] = [],
  ): Promise<ResourcePackPlan | null> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const payload = await this.resolveLinkPayload({
      minecraftVersion:
        server.minecraftVersion ?? server.declaredMinecraftVersion,
      installedPluginVersion: server.pluginVersion,
      installedTarget: server.pluginTarget,
      protocol: GATEWAY_PROTOCOL_VERSION,
      requiredCapabilities: requiredCapabilities.filter(
        (capability) => capability !== EXTENSION_GRAPH_RUNTIME_CAPABILITY,
      ),
      requiredExtensionContracts,
      bedrock: { serverId: server.id, bedrockSupport: server.bedrockSupport },
    });
    const target = payload.pluginUpdate?.target;
    if (
      !target ||
      !RESOURCE_PACK_EXACT_TARGETS.includes(target as ResourcePackExactTarget)
    )
      return null;
    if (!payload.modulePlan || payload.modulePlan.state !== "ready")
      return null;
    return {
      exactTarget: target as ResourcePackExactTarget,
      modulePlanHash: payload.modulePlan.hash,
      contributions: payload.modulePlan.modules
        .flatMap((module) =>
          module.packContribution ? [module.packContribution] : [],
        )
        .sort((left, right) => left.moduleId.localeCompare(right.moduleId)),
      bedrock: payload.modulePlan.bedrock !== undefined,
    };
  }

  /**
   * Local-checkout equivalent of the catalog plan. Caller must first authorize the live
   * loopback session; this method only binds its reported target and requirements into the
   * resource-pack input identity. No release row, certification or object-store mutation exists.
   */
  async resolveLocalResourcePackPlan(
    serverId: string,
    requiredCapabilities: string[],
    requiredExtensionContracts: ExtensionContractPin[] = [],
  ): Promise<ResourcePackPlan | null> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const minecraftVersion =
      server.minecraftVersion ?? server.declaredMinecraftVersion;
    const target = server.pluginTarget;
    if (
      !minecraftVersion ||
      !target ||
      target !== `paper-${minecraftVersion}` ||
      !RESOURCE_PACK_EXACT_TARGETS.includes(target as ResourcePackExactTarget)
    )
      return null;
    const lane = laneOf({ pluginTarget: target, minecraftVersion, declaredMinecraftVersion: null });
    const bedrock = (await this.bedrockPlans.resolve(
      { serverId: server.id, bedrockSupport: server.bedrockSupport }, lane, true,
    )).input !== null;
    return {
      exactTarget: target as ResourcePackExactTarget,
      modulePlanHash: createHash("sha256")
        .update(
          canonicalJson({
            kind: "local-development-resource-pack-plan-v1",
            minecraftVersion,
            pluginTarget: target,
            pluginVersion: server.pluginVersion ?? null,
            requiredCapabilities: [...new Set(requiredCapabilities)].sort(),
            requiredExtensionContracts: [...requiredExtensionContracts].sort(
              (left, right) =>
                left.id.localeCompare(right.id) ||
                left.version.localeCompare(right.version),
            ),
            ...(bedrock ? { bedrock } : {}),
          }),
        )
        .digest("hex"),
      contributions: [],
      bedrock,
    };
  }

  /**
   * Local-checkout equivalent of {@link resolveLinkPayload}, for an authorized local development
   * session only. The checkout supplies the kernel and modules, so the notice carries nothing but
   * the checkout's provider pins. A version the checkout pins nothing for gets no pins at all, as
   * the catalog answers an unsupported version: an empty list would retire every provider.
   *
   * With Bedrock Support on and a Set for the session's lane, the Set joins the pins exactly as it
   * joins a catalog plan (ADR-0147 §3), and the notice carries a module-less ready plan whose
   * `bedrock` section the kernel hands to the checkout's `bedrock` module. Without that, the notice
   * is unchanged: pins only, no plan.
   */
  async resolveLocalLinkPayload(params: {
    minecraftVersion: string | null | undefined;
    installedTarget?: string | null;
    bedrock?: BedrockServerInput;
  }): Promise<PluginUpdateNotice> {
    const minecraftVersion = params.minecraftVersion;
    if (!minecraftVersion) return {};
    const pins = checkoutProviderPins(minecraftVersion);
    if (!pins) {
      this.logger.warn(`The checkout's provider manifest pins nothing for Minecraft ${minecraftVersion}.`);
      return {};
    }
    const lane = laneOf({ pluginTarget: params.installedTarget ?? null, minecraftVersion, declaredMinecraftVersion: null });
    const bedrock = await this.bedrockPlans.resolve(params.bedrock, lane, true);
    if (!bedrock.input) return { dependencies: pins };
    const modulePlan = resolveServerModulePlan(pins, [], [], bedrock.input);
    if (modulePlan.state === "conflict") return { dependencies: pins, bedrock: bedrock.status };
    return {
      dependencies: modulePlan.dependencies.map((artifact) => ({ ...artifact, kind: "plugin" })),
      modulePlan,
      bedrock: bedrock.status,
    };
  }

  private withPackContributions(target: PluginReleaseTarget): PluginReleaseArtifact[] {
    const contributions = new Map((target.packContributions ?? []).map(contribution => [
      `${contribution.moduleId}@${contribution.moduleVersion}`,
      contribution,
    ]));
    return target.artifacts.map(artifact => artifact.kind === "module"
      ? { ...artifact, packContribution: contributions.get(`${artifact.id}@${artifact.version}`) }
      : artifact);
  }

  private validatePackContributions(targets: PluginReleaseTargetInput[]): void {
    for (const target of targets) {
      const modules = new Set(
        target.artifacts
          .filter(
            (artifact): artifact is PluginModuleRelease =>
              artifact.kind === "module",
          )
          .map((module) => `${module.id}@${module.version}`),
      );
      const seen = new Set<string>();
      for (const contribution of target.packContributions ?? []) {
        const identity = `${contribution.moduleId}@${contribution.moduleVersion}`;
        if (!modules.has(identity)) {
          throw new BadRequestException(
            `Pack contribution ${identity} has no matching module artifact in target ${target.target}`,
          );
        }
        if (seen.has(identity)) {
          throw new BadRequestException(
            `Pack contribution ${identity} is duplicated in target ${target.target}`,
          );
        }
        seen.add(identity);
      }
    }
  }

  private targetImmutablePayload(target: PluginReleaseTarget) {
    return {
      target: target.target,
      minecraftVersion: target.minecraftVersion,
      requiredJavaVersion: target.requiredJavaVersion,
      paperApiCoordinate: target.paperApiCoordinate,
      paperBuild: target.paperBuild,
      paperServerSha256: target.paperServerSha256,
      sourceCommit: target.sourceCommit,
      jvmSourceSha256: target.jvmSourceSha256,
      kernel: {
        key: target.kernelKey,
        sha256: target.kernelSha256,
        size: Number(target.kernelSize),
      },
      certificationManifest: {
        key: target.certificationManifestKey,
        sha256: target.certificationManifestSha256,
      },
      certification: {
        kind: target.certificationKind,
        certifiedAt: target.certifiedAt?.toISOString() ?? null,
        gates: target.certificationGates,
      },
      artifacts: target.artifacts,
      packContributions: target.packContributions ?? [],
    };
  }

  private async handleRepublish(
    input: PublishPluginReleaseInput,
    existing: PluginRelease,
  ): Promise<PluginReleaseSummary> {
    if (
      !isDeepStrictEqual(
        this.releaseImmutablePayload(existing),
        this.releaseInputImmutablePayload(input),
      )
    ) {
      throw new ConflictException(
        `Release ${input.version} (${input.channel}) is already published with a different ` +
          "immutable payload; a published version cannot be overwritten. Ship the fix as a new version.",
      );
    }

    const withdrawn = existing.targets.filter(
      (target) => target.withdrawnAt != null,
    );
    let reactivated = 0;
    if (withdrawn.length > 0) {
      reactivated = await this.releases.reactivateTargets(existing.id);
      for (const target of withdrawn) target.withdrawnAt = null;
    }
    this.logger.log(
      `Plugin release ${existing.version} (${existing.channel}) re-published — no-op (un-yanked if needed)`,
    );
    if (reactivated > 0) this.emitPublished(existing);
    return this.toSummary(existing);
  }

  private releaseImmutablePayload(release: PluginRelease): unknown {
    return this.canonicalReleasePayload({
      minProtocol: release.minProtocol,
      maxProtocol: release.maxProtocol,
      changelog: release.changelog ?? null,
      featured: release.featured,
      mandatory: release.mandatory,
      targets: release.targets.map((target) =>
        this.targetImmutablePayload(target),
      ),
    });
  }

  private releaseInputImmutablePayload(
    input: PublishPluginReleaseInput,
  ): unknown {
    return this.canonicalReleasePayload({
      minProtocol: input.minProtocol,
      maxProtocol: input.maxProtocol,
      changelog: input.changelog ?? null,
      featured: input.featured ?? false,
      mandatory: input.mandatory ?? false,
      targets: input.targets.map((target) => ({
        ...target,
        packContributions: target.packContributions ?? [],
        certification: {
          kind: target.certification.kind,
          certifiedAt: target.certification.certifiedAt
            ? new Date(target.certification.certifiedAt).toISOString()
            : null,
          gates: target.certification.gates,
        },
      })),
    });
  }

  private canonicalReleasePayload(payload: {
    minProtocol: number;
    maxProtocol: number;
    changelog: string | null;
    featured: boolean;
    mandatory: boolean;
    targets: Array<
      Record<string, unknown> & {
        target: string;
        artifacts: PluginReleaseArtifact[];
      }
    >;
  }): unknown {
    return this.stableValue({
      ...payload,
      targets: payload.targets
        .map((target) => ({
          ...target,
          artifacts: [...target.artifacts].sort((left, right) =>
            this.stableJson(left).localeCompare(this.stableJson(right)),
          ),
        }))
        .sort((left, right) => left.target.localeCompare(right.target)),
    });
  }

  private stableJson(value: unknown): string {
    return JSON.stringify(this.stableValue(value));
  }

  private stableValue(value: unknown): unknown {
    if (Array.isArray(value))
      return value.map((entry) => this.stableValue(entry));
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, entry]) => [key, this.stableValue(entry)]),
      );
    }
    return value;
  }

  private toSummary(row: PluginRelease): PluginReleaseSummary {
    return {
      version: row.version,
      channel: row.channel,
      targets: [...row.targets]
        .sort((a, b) => a.minecraftVersion.localeCompare(b.minecraftVersion))
        .map((target) => ({
          id: target.id,
          target: target.target,
          minecraftVersion: target.minecraftVersion,
          requiredJavaVersion: target.requiredJavaVersion,
          certificationKind: target.certificationKind,
          certifiedAt: target.certifiedAt?.toISOString() ?? null,
          withdrawn: target.withdrawnAt != null,
        })),
      changelog: row.changelog ?? null,
      featured: row.featured,
      mandatory: row.mandatory,
      releasedAt: row.releasedAt.toISOString(),
    };
  }

  /** The catalog accepts only evidence bytes already present on the private mirror. */
  private async verifyCertificationManifest(
    input: PublishPluginReleaseInput,
    target: PublishPluginReleaseInput["targets"][number],
  ): Promise<void> {
    let bytes: Buffer;
    try {
      const metadata = await this.s3.head(target.certificationManifest.key);
      if (
        !metadata?.ContentLength ||
        metadata.ContentLength >
          PluginReleaseService.MAX_CERTIFICATION_MANIFEST_BYTES
      ) {
        throw new Error("Certification manifest has no bounded non-zero size");
      }
      bytes = (await this.s3.download(target.certificationManifest.key)).buffer;
    } catch {
      throw new BadRequestException(
        `Certification manifest is unavailable for ${target.target}; upload and verify it before catalog publish`,
      );
    }
    if (
      bytes.length === 0 ||
      bytes.length > PluginReleaseService.MAX_CERTIFICATION_MANIFEST_BYTES
    ) {
      throw new BadRequestException(
        `Certification manifest is too large or empty for ${target.target}`,
      );
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== target.certificationManifest.sha256.toLowerCase()) {
      throw new BadRequestException(
        `Certification manifest digest mismatch for ${target.target}`,
      );
    }
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
    } catch {
      throw new BadRequestException(
        `Certification manifest is not valid JSON for ${target.target}`,
      );
    }
    const expected = {
      schemaVersion: 1,
      target: target.target,
      minecraftVersion: target.minecraftVersion,
      sourceCommit: target.sourceCommit,
      jvmSourceSha256: target.jvmSourceSha256,
      releaseSetSha256: createHash("sha256")
        .update(pluginReleaseCertificationSubjectJson(input, input.targets))
        .digest("hex"),
      certifiedAt: target.certification.certifiedAt,
      gates: PLUGIN_RELEASE_CERTIFICATION_GATES,
    };
    for (const [field, value] of Object.entries(expected)) {
      if (!isDeepStrictEqual(manifest[field], value)) {
        throw new BadRequestException(
          `Certification manifest ${field} disagrees with target ${target.target}`,
        );
      }
    }
  }
}
