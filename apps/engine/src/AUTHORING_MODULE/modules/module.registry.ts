import { BadRequestException, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { z } from "zod";
import type { ModuleDescriptor, ModuleInstance, ModuleType } from "@apeyron-engineering/shared-types";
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

/** A module instance's refusal at a path, as a 422 carries it. */
interface ModuleIssue {
  path: string;
  message: string;
  code: string;
}

type InstanceCheck =
  | { ok: true; instance: ModuleInstance }
  | { ok: false; refusal: "shell"; issues: ModuleIssue[] }
  | { ok: false; refusal: "unknown" | "config"; type: string; issues: ModuleIssue[] };

/** What every instance holds on the way in, whatever its module: an id, a type, and a config. */
const MODULE_SHELL = z.object({ id: z.string().min(1), type: z.string().min(1), config: z.unknown() }).passthrough();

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

function regionBehaviorPolicy(type: ModuleType): RegionBehaviorPolicy {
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

/** The fields a module's `authoredSchema` names that its `schema` does not hold. */
function authoredFieldsOutsideSchema(spec: ModuleSpec): string[] {
  if (!spec.authoredSchema) return [];
  const held = spec.schema instanceof z.ZodObject ? Object.keys(spec.schema.shape) : [];
  return Object.keys(spec.authoredSchema.shape).filter((field) => !held.includes(field));
}

/**
 * The modules the engine ships with — the "blocks" you drop onto a region in the flow editor.
 * Adding one starts with an entry in a category file; the availability policy below then keeps
 * it fail-closed until the authoring and runtime contract is certified. `population` is the
 * first module and keeps its own file as the documented example; the rest are grouped by category.
 *
 * NOTE ON EXECUTION: these are the AUTHORING blocks — their config schemas and validation. A
 * block only DOES something in game once the deploy path and the matching plugin capability
 * exist (ADR-0017). Registering a block here is deliberately decoupled from being able to run
 * it, so authors can compose worlds ahead of the capabilities that execute them.
 */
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

/**
 * THE MODULE REGISTRY — the mechanism behind "unlimited modules" (the n8n idea).
 *
 * It mirrors {@link ContentKindRegistry} exactly: a zod schema per module type, published as
 * JSON Schema so the web builds a config form for a module it has never heard of, plus
 * validation of an instance's config against its type. Nothing here branches on a specific
 * module — that is what keeps adding one a single file.
 *
 * The descriptor list is computed ONCE in the constructor (JSON Schema generation is
 * deterministic and served on every editor load) and handed out frozen.
 */
@Injectable()
export class ModuleRegistry {
  private readonly specs = new Map<ModuleType, ModuleSpec>();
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
      jsonSchema: z.toJSONSchema(spec.authoredSchema ?? spec.schema) as Record<string, unknown>,
      requiredCapabilities: spec.requiredCapabilities,
      targets: spec.targets,
      ownerKind: "region",
      behaviorKind: "persistent",
      ...regionBehaviorPolicy(spec.type),
    }));
  }

  /** Every registered module, as the web palette consumes it. Frozen — one computation. */
  describe(): ModuleDescriptor[] {
    return this.descriptors;
  }

  has(type: ModuleType): boolean {
    return this.specs.has(type);
  }

  descriptor(type: ModuleType): ModuleDescriptor {
    this.get(type);
    return this.descriptors.find((descriptor) => descriptor.type === type)!;
  }

  private get(type: ModuleType): ModuleSpec {
    const spec = this.specs.get(type);
    if (!spec) throw this.unknownModule(type);
    return spec;
  }

  private unknownModule(type: ModuleType): BadRequestException {
    return new BadRequestException(`Unknown module "${type}". Known modules: ${[...this.specs.keys()].join(", ")}.`);
  }

  /**
   * Validate one raw module instance and return the STORED shape: config parsed (defaults
   * applied, unknown keys stripped) and the schema version stamped. An `id` and `type` are
   * required on the way in; the config is the module's own gate. A failure is a 422 whose
   * issue paths are prefixed `config.` so the generated form can point at the wrong field.
   */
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

  /** One raw instance checked: its stored shape, or what refuses it — its shell, its module, or its config. */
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

  /**
   * Validate a whole `modules` array from a definition body. Returns the stored instances, or
   * `[]` when absent. Kept kind-agnostic on purpose: ANY content kind whose body carries a
   * `modules` array gets module validation for free, so the region is not a special case.
   */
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

  /**
   * `validateAll` of a list without throwing: the stored instances, or every refusal by path — an
   * unknown module named on its `type` — for callers that report them as diagnostics (Sprint 155b's
   * place pages).
   */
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

  /** The first module an owner carries more than once, though it may carry it once. */
  private repeatedType(instances: readonly ModuleInstance[]): ModuleDescriptor | undefined {
    const counts = new Map<string, number>();
    for (const module of instances) counts.set(module.type, (counts.get(module.type) ?? 0) + 1);
    const type = [...counts].find(([candidate, count]) => count > 1 && !this.descriptor(candidate).repeatable)?.[0];
    return type === undefined ? undefined : this.descriptor(type);
  }
}
