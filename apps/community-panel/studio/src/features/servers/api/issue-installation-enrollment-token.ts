"use client";

import { useMutation } from "@tanstack/react-query";
import { useApi, type Api } from "@/lib/api-client";
import { scopedPath } from "@/lib/api-paths";
import type { MutationConfig } from "@/lib/react-query";

export interface InstallationEnrollmentTokenIssue {
  id: string;
  token: string;
  tenantId: string;
  serverId: string;
  expiresAt: string;
  status: "pending" | "consumed" | "revoked" | "expired";
}

export type IssueInstallationEnrollmentTokenVariables = { serverId: string; tenantId?: string };

export const issueInstallationEnrollmentToken = (
  api: Api,
  { serverId, tenantId }: IssueInstallationEnrollmentTokenVariables,
) =>
  api.post<InstallationEnrollmentTokenIssue>(
    scopedPath(`servers/${serverId}/installation-enrollment-token`, tenantId),
  );

export function useIssueInstallationEnrollmentToken(config?: MutationConfig<typeof issueInstallationEnrollmentToken>) {
  const api = useApi();
  return useMutation({
    meta: { silentError: true },
    ...config,
    mutationFn: (variables: IssueInstallationEnrollmentTokenVariables) =>
      issueInstallationEnrollmentToken(api, variables),
  });
}
