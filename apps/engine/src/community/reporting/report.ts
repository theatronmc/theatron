import { z } from "zod";

const band = z.enum(["0", "1-4", "5-19", "20+"]);
export const reportSchema = z
  .object({
    version: z.literal(1),
    release: z.literal("preview"),
    profile: z.literal("community"),
    activeServers: band,
    applied: band,
    failed: band,
  })
  .strict();

export interface ReportCounts {
  activeServers: number;
  applied: number;
  failed: number;
}

function bucket(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid report count");
  if (value === 0) return "0";
  if (value < 5) return "1-4";
  if (value < 20) return "5-19";
  return "20+";
}

export function serializeReport(counts: ReportCounts): string {
  return JSON.stringify(
    reportSchema.parse({
      version: 1,
      release: "preview",
      profile: "community",
      activeServers: bucket(counts.activeServers),
      applied: bucket(counts.applied),
      failed: bucket(counts.failed),
    }),
  );
}
