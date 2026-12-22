export function executable(name: string): string {
  return Bun.which(name) ?? name;
}
