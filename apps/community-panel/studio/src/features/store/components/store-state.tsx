"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  Download,
  Hourglass,
  Link2,
  RotateCcw,
  ShoppingCart,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { SELF_HOSTED_PRODUCT_KINDS, type SelfHostedProductKind } from "@apeyron-engineering/store-contract/schemas";
import type { StoreErrorCode, StoreInstallFailure, StoreLibraryLink, StoreProduct } from "@apeyron-engineering/store-contract";
import {
  errorCode,
  storeRefusal,
  useStoreCheckout,
  useStoreInstall,
  useStoreLibrary,
  useStoreLink,
  useStoreLinkActions,
  useStoreUpdate,
} from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { connectToStore } from "../connect";
import { STORE_CURRENCY } from "../currency";
import { StoreNote } from "./store-note";
import type { StoreHolding } from "./store-shelf";

/**
 * Why an install failed, in the words Studio has for it. A tampered or unverifiable delivery reads
 * as one sentence: trying again fetches it afresh.
 */
type FailureCopy = "unverified" | "invalid" | "tooLarge" | "refunded" | "notFound" | "unreachable" | "edited" | "failed";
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

export const installFailureCopy = (failure: StoreInstallFailure | undefined): FailureCopy => (failure ? FAILURE_COPY[failure] : "failed");

interface StateTag {
  key: string;
  tone: BadgeTone;
  icon: LucideIcon;
  label: string;
}

interface StateAction {
  key: string;
  label: string;
  icon: LucideIcon;
  secondary?: boolean;
  loading: boolean;
  run: () => void;
  testId?: string;
}

interface Note {
  text: string;
  /** A failure: announced to a screen reader, in the error colour. */
  alert: boolean;
}

/** How a product stands: its tags, the one sentence of status, and the buttons the state calls for. */
interface ProductState {
  tags: StateTag[];
  note: Note | null;
  actions: StateAction[];
}

const sellable = (kind: string): kind is SelfHostedProductKind => (SELF_HOSTED_PRODUCT_KINDS as readonly string[]).includes(kind);

/** The store's refusals of a checkout Buy has its own sentence for; any other is `failed`. */
const BUY_REFUSALS: Partial<Record<StoreErrorCode, "noLongerOnSale" | "alreadyOwned" | "connectAgain" | "rateLimited">> = {
  PRODUCT_NOT_FOUND: "noLongerOnSale",
  PRODUCT_NOT_SELLABLE: "noLongerOnSale",
  PRODUCT_ALREADY_OWNED: "alreadyOwned",
  CREDENTIAL_INVALID: "connectAgain",
  RATE_LIMITED: "rateLimited",
};

/** The engine's refusals of an install or update that Studio words itself; anything else is `requestFailed`. */
const REQUEST_REFUSALS: Partial<Record<string, "refundedRequest" | "withdrawalPendingRequest" | "connectToUpdate" | "connectAgain">> = {
  STORE_PRODUCT_REFUNDED: "refundedRequest",
  STORE_PRODUCT_WITHDRAWAL_PENDING: "withdrawalPendingRequest",
  STORE_NOT_LINKED: "connectToUpdate",
  CREDENTIAL_INVALID: "connectAgain",
};

/** Why nothing installs or updates without a working link, or null when linked. */
function linkNoteKey(link: StoreLibraryLink, installed: boolean): "connectAgain" | "connectToUpdate" | "connectToInstall" | null {
  if (link === "linked") return null;
  if (link === "refused") return "connectAgain";
  return installed ? "connectToUpdate" : "connectToInstall";
}

/**
 * How the workspace stands with a product of its store, derived once from what the engine knows:
 * the tags, the one sentence of status (why there is no button, or why the last attempt failed)
 * and the buttons. Tags, note and buttons are all read from this, so they never disagree.
 *
 * Only an administrator buys, installs or updates; the others are told so. Buying needs a working
 * link: an unlinked workspace is offered Connect, and one the store refused is told to connect
 * again. Installing and updating need the link too, and a disconnected workspace keeps what it
 * installed. While a withdrawal from a purchase is pending nothing installs, updates or is bought
 * again, whatever else is true. The engine's library says what is owned (the store's shelf does
 * not): until it answers an item shows nothing, so Buy is never offered for what the workspace
 * may already own. A refused request shows as a notification.
 */
function useProductState(product: StoreProduct, storeName: string): ProductState | null {
  const t = useTranslations("Store");
  const { isWorkspaceAdmin: admin } = useAuthorization();
  const library = useStoreLibrary(product.kind === "item");
  const link = useStoreLink();
  const { start } = useStoreLinkActions();
  const checkout = useStoreCheckout();
  const install = useStoreInstall();
  const update = useStoreUpdate();
  const name = { name: storeName };
  const note = (text: string, alert = false): Note => ({ text, alert });
  const tag = (key: string, tone: BadgeTone, icon: LucideIcon, label: string): StateTag => ({ key, tone, icon, label });
  const owned = tag("owned", "success", CircleCheck, t("product.owned"));
  const refundedTag = tag("refunded", "warning", Undo2, t("install.refunded"));
  const withdrawalTag = tag("withdrawal", "warning", Hourglass, t("install.withdrawalPending"));

  const listed = product.kind === "item" ? library.data?.products.find((entry) => entry.productId === product.id) : undefined;
  const libraryLink = library.data?.link ?? "linked";
  const refused = libraryLink === "refused";
  const refuse = (error: Error) => toast.error(t(`install.${REQUEST_REFUSALS[errorCode(error) ?? ""] ?? "requestFailed"}`, name));

  const price = product.prices.find((offer) => offer.currency === STORE_CURRENCY && offer.kind === "one_time");
  const kind = product.kind;
  const sale = price && sellable(kind) && link.data && link.data.state !== "unavailable" ? { price, kind, link: link.data.state } : null;

  /** Buy, or what stands in for it: Connect, or the one sentence of why there is none. */
  const buy = (): Pick<ProductState, "note" | "actions"> => {
    if (!sale) return { note: null, actions: [] };
    if (sale.link === "pending") return { note: note(t("buy.finishConnecting")), actions: [] };
    if (sale.link === "unlinked") {
      if (!admin) return { note: note(t("buy.askAdminToConnect")), actions: [] };
      const connect: StateAction = {
        key: "connect",
        label: t("buy.connect", name),
        icon: Link2,
        secondary: true,
        loading: start.isPending,
        testId: "store-connect-prompt",
        run: () => connectToStore(start, () => toast.error(t("buy.failed", name))),
      };
      return { note: null, actions: [connect] };
    }
    if (refused) return { note: note(t("buy.connectAgain", name)), actions: [] };
    if (!admin) return { note: note(t("buy.adminsOnly")), actions: [] };
    const purchase: StateAction = {
      key: "buy",
      label: t("buy.buy"),
      icon: ShoppingCart,
      loading: checkout.isPending || checkout.isSuccess,
      run: () =>
        checkout.mutate(
          { lines: [{ ref: { type: sale.kind, id: product.id }, priceId: sale.price.id, quantity: 1 }] },
          {
            onSuccess: ({ checkoutUrl }) => window.location.assign(checkoutUrl),
            onError: (error) => {
              const refusal = storeRefusal(error);
              toast.error(t(`buy.${(refusal && BUY_REFUSALS[refusal]) || "failed"}`, name));
            },
          },
        ),
    };
    return { note: null, actions: [purchase] };
  };

  if (!listed) {
    if (product.owned) return { tags: [owned], note: null, actions: [] };
    // Whether an item is owned is the library's to say: nothing until it answers.
    if (product.kind === "item" && !library.data) return null;
    return { tags: [], ...buy() };
  }

  const installed = listed.state === "installed";
  const pending = listed.withdrawalPending === true;
  const linkKey = linkNoteKey(libraryLink, installed);

  if (installed) {
    // The engine offers no update for a refunded product, nor while a withdrawal is pending.
    const offered = listed.updateAvailable === true && libraryLink === "linked";
    const updateFailed = offered && Boolean(listed.updateFailure);
    const tags = [tag("installed", "success", CircleCheck, t("install.installed"))];
    if (pending) tags.push(withdrawalTag);
    else if (listed.refunded) tags.push(refundedTag);
    else if (offered) {
      tags.push(
        updateFailed
          ? tag("update-failed", "danger", CircleAlert, t("install.updateFailed"))
          : tag("update-available", "info", CircleArrowUp, t("install.updateAvailable")),
      );
    }
    if (pending) return { tags, note: note(t("install.withdrawalPendingInstalledNote", name)), actions: [] };
    if (listed.refunded) {
      return { tags, note: note(refused ? t("buy.connectAgain", name) : t("install.refundedNote")), actions: buy().actions };
    }
    if (linkKey) return { tags, note: note(t(`install.${linkKey}`, name)), actions: [] };
    const latest = listed.latestVersion ?? 0;
    const updateAction: StateAction[] =
      offered && admin
        ? [
            {
              key: "update",
              label: t(updateFailed ? "install.tryAgain" : "install.update", { version: latest }),
              icon: updateFailed ? RotateCcw : CircleArrowUp,
              secondary: updateFailed,
              loading: update.isPending,
              testId: "store-update",
              run: () => update.mutate(product.id, { onError: refuse }),
            },
          ]
        : [];
    // The reason of a failed update comes first, even when the store cannot be reached; while an
    // update runs, the last failure is not shown.
    if (updateFailed && admin && !update.isPending) {
      const reason = t(`install.failures.${installFailureCopy(listed.updateFailure)}`, name);
      return { tags, note: note(t("install.updateFailures", { reason, version: listed.installedVersion ?? 1 }), true), actions: updateAction };
    }
    if (!(library.data?.reachable ?? false)) return { tags, note: note(t("install.installedUnreachable", name)), actions: updateAction };
    if (offered && !admin) return { tags, note: note(t("install.adminsUpdate", { latest })), actions: [] };
    return { tags, note: null, actions: updateAction };
  }

  const failed = listed.state === "failed";
  // Never three tags: a pending withdrawal says more than a failed install.
  const tags = [listed.refunded && !pending ? refundedTag : owned];
  if (pending) tags.push(withdrawalTag);
  else if (failed) tags.push(tag("install-failed", "danger", CircleAlert, t("install.installFailed")));
  if (pending) return { tags, note: note(t("install.withdrawalPendingNote", name)), actions: [] };
  if (linkKey) return { tags, note: note(t(`install.${linkKey}`, name)), actions: listed.refunded ? buy().actions : [] };
  // A refunded copy can be bought again.
  const again = listed.refunded ? buy().actions : [];
  if (!admin) return { tags, note: note(t("install.adminsInstall")), actions: again };
  const installAction: StateAction = {
    key: "install",
    label: t(failed ? "install.tryAgain" : "install.install"),
    icon: failed ? RotateCcw : Download,
    secondary: failed,
    loading: install.isPending,
    testId: failed ? "store-install-failed" : "store-install",
    run: () => install.mutate(undefined, { onError: refuse }),
  };
  const reason = failed && !install.isPending ? note(t(`install.failures.${installFailureCopy(listed.failure)}`, name), true) : null;
  return { tags, note: reason, actions: [installAction, ...again] };
}

/** What a product's details show of its state, ready to put in the dialog. */
export interface StoreProductSlots {
  tags: ReactNode;
  note: ReactNode;
  action: ReactNode;
}

export interface StoreProductStateProps {
  product: StoreProduct;
  storeName: string;
  children: (slots: StoreProductSlots) => ReactNode;
}

/**
 * A product's state for its details, derived once: its tags, the one sentence under them and the
 * buttons beside the price, handed to `children`. One mount per open dialog.
 */
export function StoreProductState({ product, storeName, children }: StoreProductStateProps) {
  const state = useProductState(product, storeName);
  return children({
    tags: state?.tags.map(({ key, tone, icon: Icon, label }) => (
      <Badge key={key} tone={tone}>
        <Icon aria-hidden />
        {label}
      </Badge>
    )),
    note: state?.note ? <StoreNote alert={state.note.alert}>{state.note.text}</StoreNote> : null,
    action: state?.actions.map(({ key, label, icon: Icon, secondary, loading, run, testId }) => (
      <Button key={key} data-testid={testId} variant={secondary ? "secondary" : "default"} loading={loading} onClick={run}>
        <Icon aria-hidden />
        {label}
      </Button>
    )),
  });
}

/**
 * What the workspace holds of each item, from the engine's library (the store's shelf does not
 * know): owned, or refunded while its installed copy stays. Null leaves it to the shelf.
 */
export function useStoreHolding(): (product: StoreProduct) => StoreHolding | null {
  const library = useStoreLibrary();
  return (product) => {
    const owned = product.kind === "item" ? library.data?.products.find((entry) => entry.productId === product.id) : undefined;
    if (!owned) return null;
    return owned.refunded ? "refunded" : "owned";
  };
}
