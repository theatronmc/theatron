import type ts from "typescript";
import type { LintCounts } from "./lint-counts.ts";

export type AreaName = "engine" | "studio" | "packages" | "scripts";

export interface Area {
  name: AreaName;
  dir: string;
}

export interface SourceFileEntry {
  absolutePath: string;
  source: ts.SourceFile;
}

export interface ImportReference {
  specifier: string;
}

export interface FunctionMeasure {
  file: string;
  line: number;
  name: string;
  lines: number;
}

export interface FunctionReport {
  over300: number;
  over150: number;
  top: FunctionMeasure[];
}

export interface AreaReport {
  name: AreaName;
  files: number;
  relativeImports: number;
  relativeCrossingImports: number;
  commentLines: number;
  functions: FunctionReport;
  unformattedFiles: number | null;
  lint: LintCounts | null;
}

export interface GraphEdge {
  from: string;
  to: string;
  count: number;
}

export interface EngineGraphReport {
  modules: string[];
  edges: GraphEdge[];
  mutualPairs: { a: string; b: string; aToB: number; bToA: number }[];
  cycles: string[][];
  sharedIntoModules: GraphEdge[];
  publicEntryBypasses: number;
  bypassPairs: GraphEdge[];
}

export interface StudioBoundaryReport {
  publicEntryBypasses: number;
  bypassPairs: GraphEdge[];
  sharedFolderImportsIntoFeatures: number;
}

export type TypecheckName = "engine" | "studio";

export interface TypecheckResult {
  project: string;
  errors: number | null;
  errorsWithNoUncheckedIndexedAccess: number | null;
}

export interface BaselineReport {
  generatedAt: string;
  areas: AreaReport[];
  engineGraph: EngineGraphReport;
  studioBoundaries: StudioBoundaryReport;
  typecheck: Record<TypecheckName, TypecheckResult> | null;
  lintSeconds: number | null;
}
