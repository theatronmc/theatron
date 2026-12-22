import { validExtensionContractPins, type ExtensionContractPin } from "@apeyron-engineering/shared-types/extensions";
import {
  ArrayNotEmpty,
  ArrayUnique,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  Equals,
  IsISO8601,
  IsInt,
  IsDefined,
  IsIn,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  validateSync,
  ValidatorConstraint,
  Validate,
  ValidateNested,
  ValidateIf,
  type ValidatorConstraintInterface,
} from "class-validator";
import { plainToInstance, Type } from "class-transformer";
import { ListQueryDto } from "./list-query.dto.ts";
import semver from "semver";
import type {
  ModuleOptInSetting,
  PluginReleaseArtifact,
  PluginReleaseQuery,
  PluginReleaseTargetInput,
  ReleaseChannel,
} from "@apeyron-engineering/shared-types";
import {
  DEPENDENCY_KEY_PREFIX,
  MODULE_KEY_PREFIX,
  MODULE_OPT_IN_SETTINGS,
  MODULE_PACK_CONTRIBUTION_KEY,
  PLUGIN_CERTIFICATION_KEY_PREFIX,
  PROVIDER_CAPABILITY_IDS,
  RELEASE_CHANNELS,
  RESOURCE_PACK_LIMITS,
} from "@apeyron-engineering/shared-types";

class PluginModulePackContributionDto {
  @Matches(/^[a-z0-9][a-z0-9-]*$/)
  @MaxLength(128)
  moduleId: string;

  @Matches(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/)
  @MaxLength(64)
  moduleVersion: string;

  @Equals(1)
  contractVersion: 1;

  @Matches(MODULE_PACK_CONTRIBUTION_KEY)
  @MaxLength(512)
  key: string;

  @Matches(/^[a-fA-F0-9]{64}$/)
  sha256: string;

  @IsInt()
  @IsPositive()
  @Max(RESOURCE_PACK_LIMITS.assetBytes)
  size: number;

  @Equals(1)
  compilerContractMin: 1;

  @Equals(1)
  compilerContractMax: 1;
}

@ValidatorConstraint({ name: "isSemVerRange" })
class IsSemVerRangeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === "string" && value.length <= 128 && semver.validRange(value) !== null;
  }

  defaultMessage(): string {
    return "version must be a valid SemVer range";
  }
}

class ModuleRequirementDto {
  @Matches(/^[a-z0-9][a-z0-9-]*$/)
  @MaxLength(128)
  id: string;

  @Validate(IsSemVerRangeConstraint)
  version: string;
}

class PluginRequirementDto {
  @IsString()
  @MaxLength(128)
  name: string;

  @Validate(IsSemVerRangeConstraint)
  version: string;
}

class ProviderCapabilityRequirementDto {
  @IsIn(PROVIDER_CAPABILITY_IDS)
  capability: (typeof PROVIDER_CAPABILITY_IDS)[number];

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Matches(/\S/, { each: true })
  @MaxLength(128, { each: true })
  @ArrayUnique((candidate: unknown) =>
    typeof candidate === "string" ? candidate.toLocaleLowerCase("en-US") : candidate,
  )
  candidates: string[];

  @IsString()
  @Matches(/\S/)
  @MaxLength(128)
  recommended: string;
}

/**
 * One dependency pin as the CI publish body carries it, keyed by MC version. Sprint 20 wires the
 * Provisioner to this blob, so it is now validated for real (sprint-19 review finding #11): a
 * malformed pin that once sailed through `@IsObject()` would have reached the plugin as a download
 * instruction it cannot trust. `key` is an S3 key on the PRIVATE mirror and MUST sit under the
 * dependency prefix — a key outside it is how a forged manifest would try to presign an arbitrary
 * object, so it is rejected at the writer.
 */
export class PluginDependencyDto {
  @IsOptional()
  @IsIn(["plugin"])
  kind?: "plugin";

  @IsString()
  @MaxLength(128)
  name: string;

  @IsString()
  @MaxLength(64)
  version: string;

  // The SAME rule the download-url route enforces (`gateway-dependency.controller.ts`): under the
  // dependency prefix, no `..`, and only key-safe chars. Validating loosely here would let a pin
  // publish that the download endpoint then 400s — a `required` dependency the plugin can never
  // fetch. One shape, checked identically at the writer and the reader.
  @IsString()
  @MaxLength(512)
  @Matches(new RegExp(`^${DEPENDENCY_KEY_PREFIX}(?!.*\\.\\.)[\\w./-]+$`), {
    message: `key must be an object under "${DEPENDENCY_KEY_PREFIX}" (no "..", key-safe chars only)`,
  })
  key: string;

  @Matches(/^[a-fA-F0-9]{64}$/, { message: "sha256 must be a 64-char hex SHA-256 digest" })
  sha256: string;

  @IsBoolean()
  required: boolean;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(PROVIDER_CAPABILITY_IDS, { each: true })
  @ArrayUnique()
  providesCapabilities?: Array<(typeof PROVIDER_CAPABILITY_IDS)[number]>;
}

@ValidatorConstraint({ name: "extensionContractPins" })
class ExtensionContractPinsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return validExtensionContractPins(value);
  }
  defaultMessage() {
    return "extensionContracts must contain at most 128 unique exact public contract pins";
  }
}

export class PluginModuleReleaseDto {
  @IsIn(["module"])
  kind: "module";

  @Matches(/^[a-z0-9][a-z0-9-]*$/)
  @MaxLength(128)
  id: string;

  @Matches(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/,
  )
  @MaxLength(64)
  version: string;

  @IsInt()
  @Min(1)
  api: number;

  @Matches(new RegExp(`^${MODULE_KEY_PREFIX}(?!.*\\.\\.)[\\w./-]+$`), {
    message: `key must be an object under "${MODULE_KEY_PREFIX}" (no "..", key-safe chars only)`,
  })
  @MaxLength(512)
  key: string;

  @Matches(/^[a-fA-F0-9]{64}$/)
  sha256: string;

  @IsInt()
  @IsPositive()
  size: number;

  @Equals(true)
  required: true;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  provides?: string[];

  @ValidateIf((_, value) => value !== undefined)
  @Validate(ExtensionContractPinsConstraint)
  extensionContracts?: ExtensionContractPin[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ModuleRequirementDto)
  requiresModules?: ModuleRequirementDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PluginRequirementDto)
  requiresPlugins?: PluginRequirementDto[];

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((requirement: ProviderCapabilityRequirementDto) => requirement.capability)
  @ValidateNested({ each: true })
  @Type(() => ProviderCapabilityRequirementDto)
  requiresProviders?: ProviderCapabilityRequirementDto[];

  @IsOptional()
  @IsBoolean()
  automatic?: boolean;

  /** Installed only while the named Server Setting is on (ADR-0147 §1). */
  @IsOptional()
  @IsIn(MODULE_OPT_IN_SETTINGS)
  optIn?: ModuleOptInSetting;
}

@ValidatorConstraint({ name: "isPluginArtifactArray" })
class IsPluginArtifactArrayConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!Array.isArray(value) || value.length === 0) return false;
    return value.every((artifact) => {
      if (typeof artifact !== "object" || artifact === null) return false;
      const instance =
        (artifact as { kind?: unknown }).kind === "module"
          ? plainToInstance(PluginModuleReleaseDto, artifact)
          : plainToInstance(PluginDependencyDto, artifact);
      const errors = validateSync(instance, { whitelist: true, forbidNonWhitelisted: true });
      return errors.length === 0;
    });
  }

  defaultMessage(): string {
    return "artifacts must be an array of valid target-specific module/provider pins";
  }
}

class ReleaseObjectDto {
  @IsString()
  @MaxLength(512)
  key: string;

  @Matches(/^[a-fA-F0-9]{64}$/)
  sha256: string;
}

class KernelObjectDto extends ReleaseObjectDto {
  @IsInt()
  @IsPositive()
  size: number;
}

class CertificationObjectDto extends ReleaseObjectDto {
  @Matches(new RegExp(`^${PLUGIN_CERTIFICATION_KEY_PREFIX}(?!.*\\.\\.)[\\w./-]+$`), {
    message: `key must be an object under "${PLUGIN_CERTIFICATION_KEY_PREFIX}"`,
  })
  declare key: string;
}

class CertificationGatesDto {
  @Equals("passed")
  compileAndJvm: "passed";

  @Equals("passed")
  artifactBoundaryAndMetadata: "passed";

  @Equals("passed")
  controlledCatalogGatewayRuntime: "passed";

  @Equals("passed")
  realPaperProviderActionsAndRestart: "passed";
}

class CertificationDto {
  /** Historical evidence is migration-owned and cannot be minted by the publish API. */
  @Equals("verified")
  kind: "verified";

  @IsISO8601({ strict: true })
  certifiedAt: string;

  @ValidateNested()
  @IsDefined()
  @Type(() => CertificationGatesDto)
  gates: CertificationGatesDto;
}

class PluginReleaseTargetDto implements PluginReleaseTargetInput {
  @Matches(/^paper-[A-Za-z0-9][A-Za-z0-9._-]*$/)
  @MaxLength(96)
  target: string;

  @IsString()
  @MaxLength(32)
  minecraftVersion: string;

  @IsInt()
  @Min(8)
  requiredJavaVersion: number;

  @IsString()
  @MaxLength(255)
  paperApiCoordinate: string;

  @IsString()
  @MaxLength(64)
  paperBuild: string;

  @Matches(/^[a-fA-F0-9]{64}$/)
  paperServerSha256: string;

  @Matches(/^[a-fA-F0-9]{40,64}$/)
  sourceCommit: string;

  @Matches(/^[a-fA-F0-9]{64}$/)
  jvmSourceSha256: string;

  @ValidateNested()
  @Type(() => KernelObjectDto)
  kernel: KernelObjectDto;

  @ValidateNested()
  @Type(() => CertificationObjectDto)
  certificationManifest: CertificationObjectDto;

  @ValidateNested()
  @Type(() => CertificationDto)
  certification: CertificationDto;

  @Validate(IsPluginArtifactArrayConstraint)
  @Type(() => Object)
  artifacts: PluginReleaseArtifact[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(128)
  @ValidateNested({ each: true })
  @Type(() => PluginModulePackContributionDto)
  packContributions?: PluginModulePackContributionDto[];
}

/** Validates the release manifest described by `PublishPluginReleaseInput`. */
export class PublishPluginReleaseDto {
  // Must be a strict SemVer: the resolver SemVer-sorts with `semver.rcompare`, which THROWS on
  // a non-SemVer string (e.g. `1.21` or `latest`) inside the sort comparator — one bad row would
  // 500 the per-server plugin route for every server on that MC version. Validate at the only
  // writer so the catalog can never hold a version the resolver cannot parse. (Canonical SemVer
  // 2.0 regex.)
  @Matches(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/,
    { message: "version must be a valid SemVer (e.g. 0.2.0, 0.2.0-beta.1)" },
  )
  @MaxLength(64)
  version: string;

  @IsIn(RELEASE_CHANNELS)
  channel: ReleaseChannel;

  @IsInt()
  @Min(1)
  minProtocol: number;

  @IsInt()
  @Min(1)
  maxProtocol: number;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => PluginReleaseTargetDto)
  targets: PluginReleaseTargetDto[];

  @IsOptional()
  @IsString()
  changelog?: string;

  @IsOptional()
  @IsBoolean()
  featured?: boolean;

  @IsOptional()
  @IsBoolean()
  mandatory?: boolean;
}

/** The download page's version table: the shared listing paging and search, plus a channel. */
export class PluginReleaseQueryDto extends ListQueryDto implements PluginReleaseQuery {
  @IsOptional() @IsIn(RELEASE_CHANNELS) channel?: ReleaseChannel;
}
