import type { z } from "zod";
import type { ModuleType, ModuleTarget, ModuleCategory } from "@apeyron-engineering/shared-types";

/**
 * The definition of ONE module — a name, palette copy, where it attaches, and a zod schema for
 * its config. This is the whole vocabulary a module adds; everything downstream (the region
 * body, the packager, the deploy path, the web palette) reads an instance's `config` against
 * this `schema` and never needs to know what "population" actually does. That is what keeps a
 * new module a single file — the "unlimited modules" promise (the n8n idea) made structural.
 *
 * Mirrors {@link ContentKindSpec} on purpose: modules and kinds are the two extension axes and
 * they extend identically, so learning one is learning both.
 */
export interface ModuleSpec {
  type: ModuleType;
  /** Shown to the author, Italian. */
  label: string;
  /** One line under the label in the module palette. */
  hint: string;
  /** Which palette group it belongs to. */
  category: ModuleCategory;
  /** Bumped when `schema` changes incompatibly. Stored on every attached instance. */
  schemaVersion: number;
  /** The single source of truth for a module instance's `config`. */
  schema: z.ZodType;
  /**
   * What the module's owner authors of that config, when another node authors the rest: some of
   * `schema`'s fields, which the registry holds it to. The descriptor publishes this part; `schema`
   * still holds every stored and published config.
   */
  authoredSchema?: z.ZodObject;
  /** Abstract capabilities a running instance needs (ADR-0017). **Never plugin names.** */
  requiredCapabilities: string[];
  /** Where this module may be attached, so the UI only offers it in the right place. */
  targets: ModuleTarget[];
}
