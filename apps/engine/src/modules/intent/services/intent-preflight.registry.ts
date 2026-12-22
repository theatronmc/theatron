import { Injectable } from "@nestjs/common";
import type { ControlIntentType } from "engine/modules/intent/domain/intent.catalog.ts";

export interface IntentPreflightInput {
  serverId: string;
  targetUuid: string | null;
  params: Record<string, unknown>;
}
export type IntentPreflight = (input: IntentPreflightInput) => Promise<string | null>;

@Injectable()
export class IntentPreflightRegistry {
  private readonly entries = new Map<ControlIntentType, IntentPreflight>();
  register(types: readonly ControlIntentType[], preflight: IntentPreflight): () => void {
    for (const type of types) {
      if (this.entries.has(type)) throw new Error(`Intent preflight already registered: ${type}`);
      this.entries.set(type, preflight);
    }
    return () => types.forEach((type) => this.entries.delete(type));
  }
  run(type: ControlIntentType, input: IntentPreflightInput): Promise<string | null> {
    return this.entries.get(type)?.(input) ?? Promise.resolve(null);
  }
}
