/**
 * The Fidelity Report (ADR-0139 §7, Sprint 183): one line per source key of a Nexo/Oraxen item,
 * saying what Theatron made of it. `mapped` is 1:1; `approximated` changed semantics and says how;
 * `dropped` had no runtime meaning here; `refused` would need a runtime or policy change and stayed
 * out. Command lines are listed as authored: the admin reads them here, there is no approval step.
 */
export type FidelityStatus = "mapped" | "approximated" | "dropped" | "refused";

export interface FidelityLine {
  /** The source key, dotted from the item root (`Pack.model`, `Mechanics.bleeding`). */
  key: string;
  status: FidelityStatus;
  /** A stable machine code (`refused:spel-condition`, `unresolved-asset`). */
  code: string;
  /** What happened, in the admin's words. */
  detail: string;
}

export interface FidelitySummary {
  mapped: number;
  approximated: number;
  dropped: number;
  refused: number;
}

export interface FidelityItemReport {
  /** The item's key in the source file. */
  sourceId: string;
  /** Where it landed: the Platform Item slug (`theatron:<slug>`). */
  targetPath: string;
  lines: FidelityLine[];
  /** Every command line the config carried, as authored, with the sender it runs as. */
  commands: Array<{ sender: "player" | "console"; line: string; source: string }>;
}

export interface FidelityReport {
  dialect: "nexo" | "oraxen";
  items: FidelityItemReport[];
  summary: FidelitySummary;
  /** True only when the carrier could not be resolved or no texture resolved: the item cannot render. */
  blocking: boolean;
}

export function summarizeFidelity(lines: readonly FidelityLine[]): FidelitySummary {
  const summary: FidelitySummary = { mapped: 0, approximated: 0, dropped: 0, refused: 0 };
  for (const line of lines) summary[line.status] += 1;
  return summary;
}
