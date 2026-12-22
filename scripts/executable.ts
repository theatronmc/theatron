/** The absolute path of a program on `PATH`, or its bare name when none is found, so the spawn fails as it always did. */
export function executable(name: string): string {
  return Bun.which(name) ?? name;
}
