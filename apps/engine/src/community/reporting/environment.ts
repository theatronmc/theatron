export function reportingOff(env: NodeJS.ProcessEnv) {
  return env.COMMUNITY_REPORTING !== undefined && env.COMMUNITY_REPORTING !== "on";
}
