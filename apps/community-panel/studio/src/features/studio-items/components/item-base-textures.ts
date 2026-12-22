export interface BaseTextureAssignment {
  reference: string;
  textureHash: string;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function baseTextureAssets(assets: unknown): Record<string, unknown>[] {
  if (!Array.isArray(assets)) return [];
  return assets
    .map((asset) => record(asset))
    .filter((asset) => asset.kind === "texture" && asset.forModel === undefined);
}

export function baseTextureAssignments(assets: unknown): BaseTextureAssignment[] {
  return baseTextureAssets(assets)
    .map((asset, index) => ({
      reference: text(asset.sourceRef) ?? text(asset.slot) ?? `layer${index}`,
      textureHash: text(asset.sha256 ?? asset.assetId),
    }))
    .filter((assignment): assignment is BaseTextureAssignment => !!assignment.textureHash);
}
