import { communityReporting } from "engine/shared/environment/community.ts";

export function reportingOff() {
  const setting = communityReporting();
  return setting !== undefined && setting !== "on";
}
