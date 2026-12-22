"use client";

import { useTranslations } from "next-intl";
import { CircleArrowUp, CircleAlert, CircleCheck, Download, Hourglass, RotateCcw, Undo2 } from "lucide-react";
import type { StoreInstallFailure, StoreLibraryLink, StoreOwnedProduct } from "@apeyron-engineering/store-contract";
import { errorCode, useStoreInstall, useStoreLibrary, useStoreUpdate } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StoreActionColumn, StoreNote } from "./store-note";

/**
 * Why an install failed, in the words Studio has for it. A tampered or unverifiable delivery reads
 * as one sentence: nothing was installed, and trying again fetches it afresh.
 */
type FailureCopy =
  "unverified" | "invalid" | "tooLarge" | "refunded" | "notFound" | "unreachable" | "edited" | "failed";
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
  "copy-edited": "edited",
  "install-failed": "failed",
};

export const installFailureCopy = (failure: StoreInstallFailure | undefined): FailureCopy =>
  failure ? FAILURE_COPY[failure] : "failed";

/** The engine's refusals of an install or update that Studio words itself; anything else is `requestFailed`. */
const REQUEST_REFUSALS: Partial<
  Record<string, "refundedRequest" | "withdrawalPendingRequest" | "connectToUpdate" | "connectAgain">
> = {
  STORE_PRODUCT_REFUNDED: "refundedRequest",
  STORE_PRODUCT_WITHDRAWAL_PENDING: "withdrawalPendingRequest",
  STORE_NOT_LINKED: "connectToUpdate",
  CREDENTIAL_INVALID: "connectAgain",
};

/**
 * What became of a product the workspace owns: installed (and whether a newer version is offered,
 * or it was refunded), ready to install, or why the last install failed. Only an administrator
 * installs or updates; other members see how it stands. Installing and updating need the link: a
 * disconnected workspace keeps what it installed and is told to connect to update or reinstall.
 * While a withdrawal from its purchase is pending, nothing installs or updates: Studio says so.
 */
export function StoreInstall({ productId, storeName }: { productId: string; storeName: string }) {
  const t = useTranslations("Store.install");
  const { isWorkspaceAdmin } = useAuthorization();
  const library = useStoreLibrary();
  const install = useStoreInstall();
  const update = useStoreUpdate();
  const owned: StoreOwnedProduct | undefined = library.data?.products.find(
    (product) => product.productId === productId,
  );
  if (!owned) return null;
  const link = library.data?.link ?? "linked";
  const name = { name: storeName };
  const requestFailure = (error: Error | null) => {
    if (!error) return null;
    const refusal = REQUEST_REFUSALS[errorCode(error) ?? ""];
    return t(refusal ?? "requestFailed", name);
  };
  // Without a link nothing installs or updates; with a refused one, connecting again fixes it.
  const installed = owned.state === "installed";
  const linkKey = linkNoteKey(link, installed);
  const linkNote = linkKey && t(linkKey, name);

  const pending = owned.withdrawalPending === true;
  const pendingBadge = pending ? (
    <Badge tone="warning">
      <Hourglass aria-hidden />
      {t("withdrawalPending")}
    </Badge>
  ) : null;

  if (installed) {
    // The engine offers no update for a refunded product, nor while a withdrawal is pending.
    const offered = owned.updateAvailable === true && link === "linked";
    const updating = update.isPending;
    // While an update runs, the last one's failure is not shown; afterwards the answer replaces it.
    const updateFailure =
      owned.updateFailure && offered
        ? t("updateFailures", {
            reason: t(`failures.${installFailureCopy(owned.updateFailure)}`, name),
            version: owned.installedVersion ?? 1,
          })
        : null;
    const reason = updating ? null : (requestFailure(update.error) ?? updateFailure);
    const versions = { installed: owned.installedVersion ?? 1, latest: owned.latestVersion ?? 0, ...name };
    const note = installedNote({
      owned,
      linkNote,
      reachable: library.data?.reachable ?? false,
      offered,
      updating,
      reason,
      isWorkspaceAdmin,
    });
    const noteText = note && (note === "installedWithoutLink" ? t(note, { note: linkNote! }) : t(note, versions));
    return (
      <StoreActionColumn
        data-testid={
          owned.refunded
            ? "store-refunded"
            : pending
              ? "store-withdrawal-pending"
              : offered
                ? "store-update"
                : "store-installed"
        }
      >
        <div className="flex flex-wrap justify-end gap-1.5">
          <Badge tone="success">
            <CircleCheck aria-hidden />
            {t("installed")}
          </Badge>
          {owned.refunded ? (
            <Badge tone="warning">
              <Undo2 aria-hidden />
              {t("refunded")}
            </Badge>
          ) : pending ? (
            pendingBadge
          ) : offered ? (
            <Badge tone={owned.updateFailure ? "danger" : "info"}>
              {owned.updateFailure ? <CircleAlert aria-hidden /> : <CircleArrowUp aria-hidden />}
              {t(owned.updateFailure ? "updateFailed" : "updateAvailable")}
            </Badge>
          ) : null}
        </div>
        {offered && isWorkspaceAdmin ? (
          <Button
            variant={owned.updateFailure ? "secondary" : "default"}
            loading={updating}
            onClick={() => update.mutate(productId)}
          >
            {owned.updateFailure ? <RotateCcw aria-hidden /> : <CircleArrowUp aria-hidden />}
            {t(owned.updateFailure ? "tryAgain" : "update", { version: owned.latestVersion ?? 0 })}
          </Button>
        ) : null}
        {reason ? <StoreNote alert>{reason}</StoreNote> : null}
        {noteText ? <StoreNote>{noteText}</StoreNote> : null}
      </StoreActionColumn>
    );
  }

  if (pending) {
    return (
      <StoreActionColumn data-testid="store-withdrawal-pending">
        {pendingBadge}
        <StoreNote>{t("withdrawalPendingNote", name)}</StoreNote>
      </StoreActionColumn>
    );
  }

  const failed = owned.state === "failed";
  const reason =
    requestFailure(install.error) ?? (failed ? t(`failures.${installFailureCopy(owned.failure)}`, name) : null);
  const failedBadge = failed ? (
    <Badge tone="danger">
      <CircleAlert aria-hidden />
      {t("installFailed")}
    </Badge>
  ) : null;
  if (linkNote) {
    return (
      <StoreActionColumn data-testid="store-install-unlinked">
        {failedBadge}
        <StoreNote>{linkNote}</StoreNote>
      </StoreActionColumn>
    );
  }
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
      {reason ? <StoreNote alert>{reason}</StoreNote> : <StoreNote>{t("verifiedNote", name)}</StoreNote>}
    </StoreActionColumn>
  );
}

type InstalledNote =
  | "refundedNote"
  | "withdrawalPendingInstalledNote"
  | "installedWithoutLink"
  | "installedUnreachable"
  | "installedNote"
  | "updating"
  | "updateNote"
  | "adminsUpdate";

/** The sentence under an installed product, the first that applies; null when its failure already says it. */
function installedNote({
  owned,
  linkNote,
  reachable,
  offered,
  updating,
  reason,
  isWorkspaceAdmin,
}: {
  owned: StoreOwnedProduct;
  linkNote: string | null;
  reachable: boolean;
  offered: boolean;
  updating: boolean;
  reason: string | null;
  isWorkspaceAdmin: boolean;
}): InstalledNote | null {
  if (owned.refunded) return "refundedNote";
  if (owned.withdrawalPending) return "withdrawalPendingInstalledNote";
  if (linkNote) return "installedWithoutLink";
  if (!reachable) return "installedUnreachable";
  if (!offered) return "installedNote";
  if (updating) return "updating";
  // A failed update's reason already tells an administrator which version stays installed.
  if (reason && isWorkspaceAdmin) return null;
  return isWorkspaceAdmin ? "updateNote" : "adminsUpdate";
}

/** Why nothing installs or updates without a working link, or null when linked. */
function linkNoteKey(
  link: StoreLibraryLink,
  installed: boolean,
): "connectAgain" | "connectToUpdate" | "connectToInstall" | null {
  if (link === "linked") return null;
  if (link === "refused") return "connectAgain";
  return installed ? "connectToUpdate" : "connectToInstall";
}
