"use client";

import { useTranslations } from "next-intl";
import { CircleAlert, CircleCheck, Download, RotateCcw } from "lucide-react";
import type { StoreInstallFailure, StoreOwnedProduct } from "@apeyron-engineering/store-contract";
import { useStoreInstall, useStoreLibrary } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StoreActionColumn, StoreNote } from "./store-note";

/**
 * Why an install failed, in the words Studio has for it. A tampered or unverifiable delivery reads
 * as one sentence: nothing was installed, and trying again fetches it afresh.
 */
type FailureCopy = "unverified" | "invalid" | "tooLarge" | "refunded" | "notFound" | "unreachable" | "failed";
const FAILURE_COPY: Record<StoreInstallFailure, FailureCopy> = {
  malformed: "unverified",
  "contract-unsupported": "unverified",
  "key-unknown": "unverified",
  "key-invalid": "unverified",
  "digest-mismatch": "unverified",
  "signature-invalid": "unverified",
  "size-mismatch": "unverified",
  "sha256-mismatch": "unverified",
  "product-mismatch": "unverified",
  "content-invalid": "invalid",
  "too-large": "tooLarge",
  refunded: "refunded",
  "not-found": "notFound",
  "download-failed": "unreachable",
  "install-failed": "failed",
};

export const installFailureCopy = (failure: StoreInstallFailure | undefined): FailureCopy => (failure ? FAILURE_COPY[failure] : "failed");

/**
 * What became of a product the workspace owns: installed, ready to install, or why the last install
 * failed. Only an administrator installs; other members see how it stands. Updates to a newer
 * version are not offered here yet.
 */
export function StoreInstall({ productId, storeName }: { productId: string; storeName: string }) {
  const t = useTranslations("Store.install");
  const { isWorkspaceAdmin } = useAuthorization();
  const library = useStoreLibrary();
  const install = useStoreInstall();
  const owned: StoreOwnedProduct | undefined = library.data?.products.find((product) => product.productId === productId);
  if (!owned) return null;

  if (owned.state === "installed") {
    return (
      <StoreActionColumn data-testid="store-installed">
        <Badge tone="success">
          <CircleCheck aria-hidden />
          {t("installed")}
        </Badge>
        <StoreNote>{t("installedNote")}</StoreNote>
      </StoreActionColumn>
    );
  }

  const failed = owned.state === "failed";
  const reason = install.error
    ? t("requestFailed")
    : failed
      ? t(`failures.${installFailureCopy(owned.failure)}`, { name: storeName })
      : null;
  const failedBadge = failed ? (
    <Badge tone="danger">
      <CircleAlert aria-hidden />
      {t("installFailed")}
    </Badge>
  ) : null;
  if (!isWorkspaceAdmin) {
    return (
      <StoreActionColumn data-testid="store-install-members">
        {failedBadge}
        {reason ? <StoreNote alert>{reason}</StoreNote> : null}
        <StoreNote>{t("adminsInstall")}</StoreNote>
      </StoreActionColumn>
    );
  }
  return (
    <StoreActionColumn data-testid={failed ? "store-install-failed" : "store-install"}>
      {failedBadge}
      <Button variant={failed ? "secondary" : "default"} loading={install.isPending} onClick={() => install.mutate()}>
        {failed ? <RotateCcw aria-hidden /> : <Download aria-hidden />}
        {t(failed ? "tryAgain" : "install")}
      </Button>
      {reason ? <StoreNote alert>{reason}</StoreNote> : <StoreNote>{t("verifiedNote", { name: storeName })}</StoreNote>}
    </StoreActionColumn>
  );
}
