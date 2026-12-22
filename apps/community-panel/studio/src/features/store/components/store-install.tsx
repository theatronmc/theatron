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

type InstallT = ReturnType<typeof useTranslations<"Store.install">>;
type StoreName = { name: string };
type ProductViewProps = {
  t: InstallT;
  name: StoreName;
  owned: StoreOwnedProduct;
  linkNote: string | null;
  isWorkspaceAdmin: boolean;
};

const requestFailure = (t: InstallT, name: StoreName, error: Error | null) => {
  if (!error) return null;
  const refusal = REQUEST_REFUSALS[errorCode(error) ?? ""];
  return t(refusal ?? "requestFailed", name);
};

function WithdrawalPendingBadge({ t }: Readonly<{ t: InstallT }>) {
  return (
    <Badge tone="warning">
      <Hourglass aria-hidden />
      {t("withdrawalPending")}
    </Badge>
  );
}

function FailedBadge({ t, failed }: { t: InstallT; failed: boolean }) {
  return failed ? (
    <Badge tone="danger">
      <CircleAlert aria-hidden />
      {t("installFailed")}
    </Badge>
  ) : null;
}

function installedTestId(owned: StoreOwnedProduct, pending: boolean, offered: boolean) {
  if (owned.refunded) return "store-refunded";
  if (pending) return "store-withdrawal-pending";
  return offered ? "store-update" : "store-installed";
}

function InstalledStateBadge({
  t,
  owned,
  pending,
  offered,
}: Readonly<{
  t: InstallT;
  owned: StoreOwnedProduct;
  pending: boolean;
  offered: boolean;
}>) {
  if (owned.refunded) {
    return (
      <Badge tone="warning">
        <Undo2 aria-hidden />
        {t("refunded")}
      </Badge>
    );
  }
  if (pending) return <WithdrawalPendingBadge t={t} />;
  if (!offered) return null;
  return (
    <Badge tone={owned.updateFailure ? "danger" : "info"}>
      {owned.updateFailure ? <CircleAlert aria-hidden /> : <CircleArrowUp aria-hidden />}
      {t(owned.updateFailure ? "updateFailed" : "updateAvailable")}
    </Badge>
  );
}

/** Why the last update did not apply: the request's refusal while none runs, else the engine's recorded failure. */
function updateReason(
  { t, name, owned }: Pick<ProductViewProps, "t" | "name" | "owned">,
  offered: boolean,
  update: ReturnType<typeof useStoreUpdate>,
) {
  // While an update runs, the last one's failure is not shown; afterwards the answer replaces it.
  if (update.isPending) return null;
  const updateFailure =
    owned.updateFailure && offered
      ? t("updateFailures", {
          reason: t(`failures.${installFailureCopy(owned.updateFailure)}`, name),
          version: owned.installedVersion ?? 1,
        })
      : null;
  return requestFailure(t, name, update.error) ?? updateFailure;
}

function InstalledProduct({
  productId,
  link,
  reachable,
  update,
  ...view
}: ProductViewProps & {
  productId: string;
  link: StoreLibraryLink;
  reachable: boolean;
  update: ReturnType<typeof useStoreUpdate>;
}) {
  const { t, name, owned, linkNote, isWorkspaceAdmin } = view;
  const pending = owned.withdrawalPending === true;
  // The engine offers no update for a refunded product, nor while a withdrawal is pending.
  const offered = owned.updateAvailable === true && link === "linked";
  const updating = update.isPending;
  const reason = updateReason(view, offered, update);
  const versions = { installed: owned.installedVersion ?? 1, latest: owned.latestVersion ?? 0, ...name };
  const note = installedNote({ owned, linkNote, reachable, offered, updating, reason, isWorkspaceAdmin });
  const noteText = note && (note === "installedWithoutLink" ? t(note, { note: linkNote ?? "" }) : t(note, versions));
  return (
    <StoreActionColumn data-testid={installedTestId(owned, pending, offered)}>
      <div className="flex flex-wrap justify-end gap-1.5">
        <Badge tone="success">
          <CircleCheck aria-hidden />
          {t("installed")}
        </Badge>
        <InstalledStateBadge t={t} owned={owned} pending={pending} offered={offered} />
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

function InstallableProduct({ install, ...view }: ProductViewProps & { install: ReturnType<typeof useStoreInstall> }) {
  const { t, name, owned, linkNote, isWorkspaceAdmin } = view;
  const failed = owned.state === "failed";
  const reason =
    requestFailure(t, name, install.error) ??
    (failed ? t(`failures.${installFailureCopy(owned.failure)}`, name) : null);
  if (linkNote) {
    return (
      <StoreActionColumn data-testid="store-install-unlinked">
        <FailedBadge t={t} failed={failed} />
        <StoreNote>{linkNote}</StoreNote>
      </StoreActionColumn>
    );
  }
  if (!isWorkspaceAdmin) {
    return (
      <StoreActionColumn data-testid="store-install-members">
        <FailedBadge t={t} failed={failed} />
        {reason ? <StoreNote alert>{reason}</StoreNote> : null}
        <StoreNote>{t("adminsInstall")}</StoreNote>
      </StoreActionColumn>
    );
  }
  return (
    <StoreActionColumn data-testid={failed ? "store-install-failed" : "store-install"}>
      <FailedBadge t={t} failed={failed} />
      <Button variant={failed ? "secondary" : "default"} loading={install.isPending} onClick={() => install.mutate()}>
        {failed ? <RotateCcw aria-hidden /> : <Download aria-hidden />}
        {t(failed ? "tryAgain" : "install")}
      </Button>
      {reason ? <StoreNote alert>{reason}</StoreNote> : <StoreNote>{t("verifiedNote", name)}</StoreNote>}
    </StoreActionColumn>
  );
}

/**
 * What became of a product the workspace owns: installed (and whether a newer version is offered,
 * or it was refunded), ready to install, or why the last install failed. Only an administrator
 * installs or updates; other members see how it stands. Installing and updating need the link: a
 * disconnected workspace keeps what it installed and is told to connect to update or reinstall.
 * While a withdrawal from its purchase is pending, nothing installs or updates: Studio says so.
 */
export function StoreInstall({ productId, storeName }: Readonly<{ productId: string; storeName: string }>) {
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
  // Without a link nothing installs or updates; with a refused one, connecting again fixes it.
  const installed = owned.state === "installed";
  const linkKey = linkNoteKey(link, installed);
  const linkNote = linkKey && t(linkKey, name);
  const view = { t, name, owned, linkNote, isWorkspaceAdmin };

  if (installed) {
    return (
      <InstalledProduct
        {...view}
        productId={productId}
        link={link}
        reachable={library.data?.reachable ?? false}
        update={update}
      />
    );
  }
  if (owned.withdrawalPending === true) {
    return (
      <StoreActionColumn data-testid="store-withdrawal-pending">
        <WithdrawalPendingBadge t={t} />
        <StoreNote>{t("withdrawalPendingNote", name)}</StoreNote>
      </StoreActionColumn>
    );
  }
  return <InstallableProduct {...view} install={install} />;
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
