import { BadRequestException, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { z } from "zod";
import type { ModuleDescriptor, ModuleInstance } from "@apeyron-engineering/shared-types";
import type { ModuleSpec } from "./module.ts";
import { populationModule } from "./kinds/population.module.ts";
import { creatureModules } from "./catalog/creatures.ts";
import { environmentModules } from "./catalog/environment.ts";
import { playerModules } from "./catalog/player.ts";
import { ruleModules } from "./catalog/rules.ts";
import { movementModules } from "./catalog/movement.ts";
import { gameplayModules } from "./catalog/gameplay.ts";
import { ambienceModules } from "./catalog/ambience.ts";
import { worldModules } from "./catalog/world.ts";

type RegionBehaviorPolicy = Pick<
  ModuleDescriptor,
  "repeatable" | "authoringAvailability" | "authoringReason" | "runtimeSupport"
>;

interface ModuleIssue {
  path: string;
  message: string;
  code: string;
}

type InstanceCheck =
  | { ok: true; instance: ModuleInstance }
  | { ok: false; refusal: "shell"; issues: ModuleIssue[] }
  | { ok: false; refusal: "unknown" | "config"; type: string; issues: ModuleIssue[] };

const MODULE_SHELL = z.object({ id: z.string().min(1), type: z.string().min(1), config: z.unknown() }).loose();

const UNAVAILABLE: Record<string, string> = {
  "boss-encounter": "The Region runtime does not support Boss encounters yet.",
  "capture-point": "The Region runtime does not support capture points yet.",
  "paste-structure": "The Region runtime does not support pasting structures yet.",
  "block-regeneration": "The Region runtime does not support block regeneration yet.",
};

const AVAILABLE = new Set([
  "population",
  "animal-population",
  "checkpoint",
  "mob-spawner",
  "keep-chunks-loaded",
  "potion-effects",
  "allow-flight",
  "entry-requirement",
  "item-use-restriction",
  "keep-inventory",
  "launch-pad",
  "wave-spawner",
  "ambient-particles",
  "ambient-sound",
]);

function regionBehaviorPolicy(type: string): RegionBehaviorPolicy {
  const unavailableReason = UNAVAILABLE[type];
  if (unavailableReason)
    return {
      repeatable: false,
      authoringAvailability: "unavailable",
      runtimeSupport: "unsupported",
      authoringReason: unavailableReason,
    };
  if (AVAILABLE.has(type))
    return {
      repeatable: false,
      authoringAvailability: "available",
      runtimeSupport: "supported",
    };
  return {
    repeatable: false,
    authoringAvailability: "unavailable",
    runtimeSupport: "unsupported",
    authoringReason: "This behavior is not yet certified on the supported runtime.",
  };
}

function authoredFieldsOutsideSchema(spec: ModuleSpec): string[] {
  if (!spec.authoredSchema) return [];
  const held = spec.schema instanceof z.ZodObject ? Object.keys(spec.schema.shape) : [];
  return Object.keys(spec.authoredSchema.shape).filter((field) => !held.includes(field));
}

const REGISTERED: ModuleSpec[] = [
  populationModule,
  ...creatureModules,
  ...environmentModules,
  ...playerModules,
  ...ruleModules,
  ...movementModules,
  ...gameplayModules,
  ...ambienceModules,
  ...worldModules,
];

@Injectable()
export class ModuleRegistry {
  private readonly specs = new Map<string, ModuleSpec>();
  private readonly descriptors: ModuleDescriptor[];

  constructor() {
    for (const spec of REGISTERED) {
      if (this.specs.has(spec.type)) {
        throw new Error(`Duplicate module registered: "${spec.type}"`);
      }
      const unheld = authoredFieldsOutsideSchema(spec);
      if (unheld.length) {
        throw new Error(`Module "${spec.type}" authors fields its schema does not hold: ${unheld.join(", ")}`);
      }
      this.specs.set(spec.type, spec);
    }
    this.descriptors = REGISTERED.map((spec) => ({
      type: spec.type,
      label: spec.label,
      hint: spec.hint,
      category: spec.category,
      schemaVersion: spec.schemaVersion,
      jsonSchema: z.toJSONSchema(spec.authoredSchema ?? spec.schema),
      requiredCapabilities: spec.requiredCapabilities,
      targets: spec.targets,
      ownerKind: "region",
      behaviorKind: "persistent",
      ...regionBehaviorPolicy(spec.type),
    }));
  }

  describe(): ModuleDescriptor[] {
    return this.descriptors;
  }

  has(type: string): boolean {
    return this.specs.has(type);
  }

  descriptor(type: string): ModuleDescriptor {
    this.get(type);
    const descriptor = this.descriptors.find((candidate) => candidate.type === type);
    if (!descriptor) throw this.unknownModule(type);
    return descriptor;
  }

  private get(type: string): ModuleSpec {
    const spec = this.specs.get(type);
    if (!spec) throw this.unknownModule(type);
    return spec;
  }

  private unknownModule(type: string): BadRequestException {
    return new BadRequestException(`Unknown module "${type}". Known modules: ${[...this.specs.keys()].join(", ")}.`);
  }

  validateInstance(raw: unknown, index: number): ModuleInstance {
    const check = this.checkInstance(raw, index);
    if (check.ok) return check.instance;
    switch (check.refusal) {
      case "shell":
        throw new UnprocessableEntityException({
          message: `Module #${index + 1} does not have a valid shape (it needs an id and a type).`,
          issues: check.issues,
        });
      case "unknown":
        throw this.unknownModule(check.type);
      case "config":
        throw new UnprocessableEntityException({
          message: `The configuration of module "${check.type}" is not valid.`,
          moduleType: check.type,
          issues: check.issues,
        });
    }
  }

  private checkInstance(raw: unknown, index: number): InstanceCheck {
    const shell = MODULE_SHELL.safeParse(raw);
    if (!shell.success)
      return {
        ok: false,
        refusal: "shell",
        issues: shell.error.issues.map((i) => ({
          path: `modules.${index}.${i.path.join(".")}`,
          message: i.message,
          code: i.code,
        })),
      };
    const spec = this.specs.get(shell.data.type);
    if (!spec)
      return {
        ok: false,
        refusal: "unknown",
        type: shell.data.type,
        issues: [
          {
            path: `modules.${index}.type`,
            message: `The behavior “${shell.data.type}” does not exist.`,
            code: "custom",
          },
        ],
      };
    const parsed = spec.schema.safeParse(shell.data.config ?? {});
    if (!parsed.success)
      return {
        ok: false,
        refusal: "config",
        type: shell.data.type,
        issues: parsed.error.issues.map((i) => ({
          path: `modules.${index}.config.${i.path.join(".")}`,
          message: i.message,
          code: i.code,
        })),
      };
    return {
      ok: true,
      instance: {
        ...shell.data,
        id: shell.data.id,
        type: shell.data.type,
        schemaVersion: spec.schemaVersion,
        config: parsed.data as Record<string, unknown>,
      },
    };
  }

  validateAll(modules: unknown): ModuleInstance[] {
    if (modules === undefined || modules === null) return [];
    if (!Array.isArray(modules)) {
      throw new UnprocessableEntityException({
        message: "The `modules` field must be a list.",
        issues: [{ path: "modules", message: "expected a list", code: "invalid_type" }],
      });
    }
    const validated = modules.map((m, i) => this.validateInstance(m, i));
    const repeated = this.repeatedType(validated);
    if (repeated) throw new UnprocessableEntityException(`The behavior “${repeated.label}” can only be added once.`);
    return validated;
  }

  safeValidateAll(
    modules: readonly unknown[],
  ): { ok: true; modules: ModuleInstance[] } | { ok: false; issues: ModuleIssue[] } {
    const checks = modules.map((raw, index) => this.checkInstance(raw, index));
    const issues = checks.flatMap((check) => (check.ok ? [] : check.issues));
    if (issues.length) return { ok: false, issues };
    const validated = checks.flatMap((check) => (check.ok ? [check.instance] : []));
    const repeated = this.repeatedType(validated);
    return repeated
      ? {
          ok: false,
          issues: [
            { path: "modules", message: `The behavior “${repeated.label}” can only be added once.`, code: "custom" },
          ],
        }
      : { ok: true, modules: validated };
  }

  private repeatedType(instances: readonly ModuleInstance[]): ModuleDescriptor | undefined {
    const counts = new Map<string, number>();
    for (const module of instances) counts.set(module.type, (counts.get(module.type) ?? 0) + 1);
    const type = [...counts].find(([candidate, count]) => count > 1 && !this.descriptor(candidate).repeatable)?.[0];
    return type === undefined ? undefined : this.descriptor(type);
  }
}
