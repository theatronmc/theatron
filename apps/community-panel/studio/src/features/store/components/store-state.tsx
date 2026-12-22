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
import type {
  StoreErrorCode,
  StoreInstallFailure,
  StoreLibrary,
  StoreLibraryLink,
  StoreProduct,
} from "@apeyron-engineering/store-contract";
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
import { connectToStore } from "@/features/store/utils/connect";
import { STORE_CURRENCY } from "@/features/store/utils/currency";
import { StoreNote } from "./store-note";
import type { StoreHolding } from "./store-shelf";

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
  alert: boolean;
}

interface ProductState {
  tags: StateTag[];
  note: Note | null;
  actions: StateAction[];
}

const sellable = (kind: string): kind is SelfHostedProductKind =>
  (SELF_HOSTED_PRODUCT_KINDS as readonly string[]).includes(kind);

const BUY_REFUSALS: Partial<
  Record<StoreErrorCode, "noLongerOnSale" | "alreadyOwned" | "connectAgain" | "rateLimited">
> = {
  PRODUCT_NOT_FOUND: "noLongerOnSale",
  PRODUCT_NOT_SELLABLE: "noLongerOnSale",
  PRODUCT_ALREADY_OWNED: "alreadyOwned",
  CREDENTIAL_INVALID: "connectAgain",
  RATE_LIMITED: "rateLimited",
};

const REQUEST_REFUSALS: Partial<
  Record<string, "refundedRequest" | "withdrawalPendingRequest" | "connectToUpdate" | "connectAgain">
> = {
  STORE_PRODUCT_REFUNDED: "refundedRequest",
  STORE_PRODUCT_WITHDRAWAL_PENDING: "withdrawalPendingRequest",
  STORE_NOT_LINKED: "connectToUpdate",
  CREDENTIAL_INVALID: "connectAgain",
};

function linkNoteKey(
  link: StoreLibraryLink,
  installed: boolean,
): "connectAgain" | "connectToUpdate" | "connectToInstall" | null {
  if (link === "linked") return null;
  if (link === "refused") return "connectAgain";
  return installed ? "connectToUpdate" : "connectToInstall";
}

type Translate = ReturnType<typeof useTranslations<"Store">>;
type Listed = StoreLibrary["products"][number];

const note = (text: string, alert = false): Note => ({ text, alert });
const tag = (key: string, tone: BadgeTone, icon: LucideIcon, label: string): StateTag => ({ key, tone, icon, label });

interface Standing {
  t: Translate;
  name: { name: string };
  admin: boolean;
  refused: boolean;
  libraryLink: StoreLibraryLink;
  reachable: boolean;
  update: ReturnType<typeof useStoreUpdate>;
  install: ReturnType<typeof useStoreInstall>;
  refuse: (error: Error) => void;
  buy: () => Pick<ProductState, "note" | "actions">;
  product: StoreProduct;
}

function useBuy(product: StoreProduct, storeName: string, admin: boolean, refused: boolean) {
  const t = useTranslations("Store");
  const link = useStoreLink();
  const { start } = useStoreLinkActions();
  const checkout = useStoreCheckout();
  const name = { name: storeName };
  const price = product.prices.find((offer) => offer.currency === STORE_CURRENCY && offer.kind === "one_time");
  const kind = product.kind;
  const sale =
    price && sellable(kind) && link.data && link.data.state !== "unavailable"
      ? { price, kind, link: link.data.state }
      : null;

  const connect = (): Pick<ProductState, "note" | "actions"> => {
    if (!admin) return { note: note(t("buy.askAdminToConnect")), actions: [] };
    const action: StateAction = {
      key: "connect",
      label: t("buy.connect", name),
      icon: Link2,
      secondary: true,
      loading: start.isPending,
      testId: "store-connect-prompt",
      run: () => connectToStore(start, () => toast.error(t("buy.failed", name))),
    };
    return { note: null, actions: [action] };
  };

  return (): Pick<ProductState, "note" | "actions"> => {
    if (!sale) return { note: null, actions: [] };
    if (sale.link === "pending") return { note: note(t("buy.finishConnecting")), actions: [] };
    if (sale.link === "unlinked") return connect();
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
}

function installedTags({ t }: Standing, listed: Listed, offered: boolean, updateFailed: boolean): StateTag[] {
  const tags = [tag("installed", "success", CircleCheck, t("install.installed"))];
  if (listed.withdrawalPending === true) {
    tags.push(tag("withdrawal", "warning", Hourglass, t("install.withdrawalPending")));
  } else if (listed.refunded) {
    tags.push(tag("refunded", "warning", Undo2, t("install.refunded")));
  } else if (offered && updateFailed) {
    tags.push(tag("update-failed", "danger", CircleAlert, t("install.updateFailed")));
  } else if (offered) {
    tags.push(tag("update-available", "info", CircleArrowUp, t("install.updateAvailable")));
  }
  return tags;
}

function updateActions(
  { t, admin, update, refuse, product }: Standing,
  listed: Listed,
  offered: boolean,
  updateFailed: boolean,
): StateAction[] {
  if (!offered || !admin) return [];
  return [
    {
      key: "update",
      label: t(updateFailed ? "install.tryAgain" : "install.update", { version: listed.latestVersion ?? 0 }),
      icon: updateFailed ? RotateCcw : CircleArrowUp,
      secondary: updateFailed,
      loading: update.isPending,
      testId: "store-update",
      run: () => update.mutate(product.id, { onError: refuse }),
    },
  ];
}

function installedState(standing: Standing, listed: Listed): ProductState {
  const { t, name, admin, refused, libraryLink, reachable, update, buy } = standing;
  const offered = listed.updateAvailable === true && libraryLink === "linked";
  const updateFailed = offered && Boolean(listed.updateFailure);
  const tags = installedTags(standing, listed, offered, updateFailed);
  if (listed.withdrawalPending === true) {
    return { tags, note: note(t("install.withdrawalPendingInstalledNote", name)), actions: [] };
  }
  if (listed.refunded) {
    return {
      tags,
      note: note(refused ? t("buy.connectAgain", name) : t("install.refundedNote")),
      actions: buy().actions,
    };
  }
  const linkKey = linkNoteKey(libraryLink, true);
  if (linkKey) return { tags, note: note(t(`install.${linkKey}`, name)), actions: [] };
  const actions = updateActions(standing, listed, offered, updateFailed);
  if (updateFailed && admin && !update.isPending) {
    const reason = t(`install.failures.${installFailureCopy(listed.updateFailure)}`, name);
    return {
      tags,
      note: note(t("install.updateFailures", { reason, version: listed.installedVersion ?? 1 }), true),
      actions,
    };
  }
  if (!reachable) return { tags, note: note(t("install.installedUnreachable", name)), actions };
  if (offered && !admin) {
    return { tags, note: note(t("install.adminsUpdate", { latest: listed.latestVersion ?? 0 })), actions: [] };
  }
  return { tags, note: null, actions };
}

function notInstalledState(standing: Standing, listed: Listed): ProductState {
  const { t, name, admin, libraryLink, install, refuse, buy } = standing;
  const pending = listed.withdrawalPending === true;
  const failed = listed.state === "failed";
  const owned = tag("owned", "success", CircleCheck, t("product.owned"));
  const refundedTag = tag("refunded", "warning", Undo2, t("install.refunded"));
  const tags = [listed.refunded && !pending ? refundedTag : owned];
  if (pending) tags.push(tag("withdrawal", "warning", Hourglass, t("install.withdrawalPending")));
  else if (failed) tags.push(tag("install-failed", "danger", CircleAlert, t("install.installFailed")));
  if (pending) return { tags, note: note(t("install.withdrawalPendingNote", name)), actions: [] };
  const again = listed.refunded ? buy().actions : [];
  const linkKey = linkNoteKey(libraryLink, false);
  if (linkKey) return { tags, note: note(t(`install.${linkKey}`, name)), actions: again };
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
  const reason =
    failed && !install.isPending ? note(t(`install.failures.${installFailureCopy(listed.failure)}`, name), true) : null;
  return { tags, note: reason, actions: [installAction, ...again] };
}

function useProductState(product: StoreProduct, storeName: string): ProductState | null {
  const t = useTranslations("Store");
  const { isWorkspaceAdmin: admin } = useAuthorization();
  const library = useStoreLibrary(product.kind === "item");
  const install = useStoreInstall();
  const update = useStoreUpdate();
  const name = { name: storeName };
  const listed =
    product.kind === "item" ? library.data?.products.find((entry) => entry.productId === product.id) : undefined;
  const libraryLink = library.data?.link ?? "linked";
  const refused = libraryLink === "refused";
  const refuse = (error: Error) =>
    toast.error(t(`install.${REQUEST_REFUSALS[errorCode(error) ?? ""] ?? "requestFailed"}`, name));
  const buy = useBuy(product, storeName, admin, refused);
  const standing: Standing = {
    t,
    name,
    admin,
    refused,
    libraryLink,
    reachable: library.data?.reachable ?? false,
    update,
    install,
    refuse,
    buy,
    product,
  };

  if (listed)
    return listed.state === "installed" ? installedState(standing, listed) : notInstalledState(standing, listed);
  if (product.owned)
    return { tags: [tag("owned", "success", CircleCheck, t("product.owned"))], note: null, actions: [] };
  if (product.kind === "item" && !library.data) return null;
  return { tags: [], ...buy() };
}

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

export function StoreProductState({ product, storeName, children }: Readonly<StoreProductStateProps>) {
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
      <Button
        key={key}
        data-testid={testId}
        variant={secondary ? "secondary" : "default"}
        loading={loading}
        onClick={run}
      >
        <Icon aria-hidden />
        {label}
      </Button>
    )),
  });
}

export function useStoreHolding(): (product: StoreProduct) => StoreHolding | null {
  const library = useStoreLibrary();
  return (product) => {
    const owned =
      product.kind === "item" ? library.data?.products.find((entry) => entry.productId === product.id) : undefined;
    if (!owned) return null;
    return owned.refunded ? "refunded" : "owned";
  };
}
