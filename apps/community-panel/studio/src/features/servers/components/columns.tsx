"use client";

import Link from "@/components/navigation/guarded-link";
import { type ColumnDef } from "@tanstack/react-table";
import { RowAction, RowActions } from "@/components/admin/row-action";
import { RowActionMenu } from "@/components/admin/row-action-menu";
import { MobileCardActions, MobileCardMeta } from "@/components/admin/mobile-card";
import { LinkStatus, LinkStatusDot } from "@/components/ui/link-status";
import { useLinkStatusLabel } from "@/i18n/shared-component-labels";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { ServerMark } from "@/features/servers/components/server-identity";
import { Edit, Globe, KeyRound, Power, Trash2, Users } from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { useServerDialogs } from "@/features/servers/context/servers-context";
import { useAuthorization } from "@/components/auth/authorization";
import {
  ServerType,
  type ServerLinkRow,
  type ServerSummary,
  type FormatLocale,
} from "@apeyron-engineering/shared-types";

type ColumnsT = ReturnType<typeof useTranslations<"ServersColumns">>;

function linkDetail(link: ServerLinkRow, t: ColumnsT, locale: FormatLocale): string {
  return link.status === "online"
    ? [link.pluginVersion, link.minecraftVersion].filter(Boolean).join(" · ") ||
        t("connected")
    : link.status === "never-connected"
      ? t("neverConnected")
      : link.lastSeenAt
        ? t("lastSeen", { date: new Date(link.lastSeenAt).toLocaleString(locale) })
        : t("offline");
}

function LinkCell({ link }: { link: ServerLinkRow | undefined }) {
  const t = useTranslations("ServersColumns");
  const locale = useFormatLocale();
  const statusLabel = useLinkStatusLabel();
  if (!link) return <span className="text-muted-foreground">—</span>;

  const detail = linkDetail(link, t, locale);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-3">
          <LinkStatus status={link.status} label={statusLabel(link.status)} />
          {link.onlinePlayers != null && (
            <span className="text-muted-foreground inline-flex items-center gap-1 font-mono text-xs tabular-nums">
              <Users className="size-3" aria-hidden />
              {link.onlinePlayers}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>{detail}</TooltipContent>
    </Tooltip>
  );
}

/** Connection credentials are issued only through enrollment. Fleet actions can link to that flow. */
function ServerRowActions({
  server,
  authoring,
}: {
  server: ServerSummary;
  authoring: boolean;
}) {
  const t = useTranslations("ServersColumns");
  const { actionDialog, statusDialog, removeDialog } = useServerDialogs();
  const isActive = server.active ?? true;
  const { isWorkspaceAdmin: isAdmin } = useAuthorization();

  return (
    <RowActions>
      {authoring && (
        <RowAction
          icon={Globe}
          label={t("configureWorldLabel", { name: server.name })}
          tooltip={t("configureWorldTooltip")}
          href={`/workspace/servers/${server.id}`}
          data-testid="open-world"
        />
      )}
      {isAdmin && (
        <RowActionMenu
          label={t("moreActionsLabel", { name: server.name })}
          actions={[
            authoring && {
              id: "connect",
              label: t("connectTooltip"),
              icon: KeyRound,
              href: `/workspace/servers/${server.id}/overview`,
            },
            {
              id: "edit",
              label: t("editTooltip"),
              icon: Edit,
              onSelect: () => {
                actionDialog.setRow(server);
                actionDialog.setOpen(true);
              },
            },
            {
              id: "status",
              label: isActive ? t("deactivateTooltip") : t("activateTooltip"),
              icon: Power,
              destructive: isActive,
              onSelect: () => {
                statusDialog.setRow(server);
                statusDialog.setOpen(true);
              },
            },
            {
              id: "remove",
              label: t("removeTooltip"),
              icon: Trash2,
              destructive: true,
              onSelect: () => {
                removeDialog.setRow(server);
                removeDialog.setOpen(true);
              },
            },
          ]}
        />
      )}
    </RowActions>
  );
}

function ServerRowIdentity({
  server,
  size,
  authoring,
  t,
}: {
  server: ServerSummary;
  size: number;
  authoring: boolean;
  t: ColumnsT;
}) {
  const type = server.type as ServerType;
  const inactive = !(server.active ?? true);
  const identity = (
    <span className="flex min-w-0 items-center gap-3">
      <ServerMark id={server.id} name={server.name} size={size} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{server.name}</span>
        <span className="text-muted-foreground block text-xs">
          {type === ServerType.SCHOOL ? t("typeSchool") : t("typePrivate")}
          {inactive && <span className="text-status-offline"> · {t("deactivated")}</span>}
        </span>
      </span>
    </span>
  );

  return authoring ? (
    <Link
      href={`/workspace/servers/${server.id}/overview`}
      className="hover:text-primary block transition-colors duration-[var(--duration-quick)]"
    >
      {identity}
    </Link>
  ) : (
    identity
  );
}

export function useServerColumns(
  links?: Map<string, ServerLinkRow>,
  /** Allows workspace links for the caller’s own tenant. */
  authoring = false,
): ColumnDef<ServerSummary>[] {
  const t = useTranslations("ServersColumns");
  const locale = useFormatLocale();
  return useMemo(() => buildColumns(t, locale, links, authoring), [t, locale, links, authoring]);
}

function buildColumns(
  t: ColumnsT,
  locale: FormatLocale,
  links: Map<string, ServerLinkRow> | undefined,
  authoring: boolean,
): ColumnDef<ServerSummary>[] {
  return [
    {
      accessorFn: (row) => row.name || "",
      id: "name",
      header: t("server"),
      cell: ({ row }) => <ServerRowIdentity server={row.original} size={32} authoring={authoring} t={t} />,
    },
    {
      id: "link",
      header: t("connection"),
      cell: ({ row }) => <LinkCell link={links?.get(row.original.id)} />,
    },
    {
      accessorFn: (row) => row.minecraftVersion || row.declaredMinecraftVersion || "",
      id: "minecraftVersion",
      header: t("minecraft"),
      cell: ({ row }) => (
        <span className="text-mono">
          {links?.get(row.original.id)?.minecraftVersion ??
            row.original.declaredMinecraftVersion ??
            "—"}
        </span>
      ),
    },
    {
      accessorFn: (row) => row.createdAt || "",
      id: "createdAt",
      header: t("created"),
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.createdAt
            ? new Date(row.original.createdAt).toLocaleDateString(locale)
            : "—"}
        </span>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("actions")}</span>,
      cell: ({ row }) => (
        <ServerRowActions server={row.original} authoring={authoring} />
      ),
    },
  ];
}

export function useServerMobileCard(
  links?: Map<string, ServerLinkRow>,
  authoring = false,
) {
  const t = useTranslations("ServersColumns");
  const locale = useFormatLocale();
  const statusLabel = useLinkStatusLabel();
  return useMemo(
    () => buildServerMobileCard(t, locale, statusLabel, links, authoring),
    [t, locale, statusLabel, links, authoring],
  );
}

function buildServerMobileCard(
  t: ColumnsT,
  locale: FormatLocale,
  statusLabel: ReturnType<typeof useLinkStatusLabel>,
  links: Map<string, ServerLinkRow> | undefined,
  authoring: boolean,
) {
  return function ServerMobileCard(server: ServerSummary) {
    const link = links?.get(server.id);
    const minecraftVersion = link?.minecraftVersion ?? server.declaredMinecraftVersion;

    return (
      <>
        <ServerRowIdentity server={server} size={40} authoring={authoring} t={t} />

        <MobileCardMeta
          items={[
            {
              label: t("connection"),
              value: link ? (
                <span className="flex min-w-0 flex-col items-end gap-0.5">
                  <span className="inline-flex items-center gap-2 text-sm">
                    <LinkStatusDot status={link.status} />
                    {statusLabel(link.status)}
                    {link.onlinePlayers != null && (
                      <span className="text-muted-foreground inline-flex items-center gap-1 font-mono text-xs tabular-nums">
                        <Users className="size-3" aria-hidden />
                        {link.onlinePlayers}
                      </span>
                    )}
                  </span>
                  <span className="text-muted-foreground text-[11px]">
                    {linkDetail(link, t, locale)}
                  </span>
                </span>
              ) : (
                "—"
              ),
            },
            {
              label: t("minecraft"),
              value: minecraftVersion ? <span className="font-mono text-xs">{minecraftVersion}</span> : "—",
            },
            {
              label: t("created"),
              value: server.createdAt
                ? new Date(server.createdAt).toLocaleDateString(locale)
                : "—",
            },
          ]}
        />

        <MobileCardActions>
          <ServerRowActions server={server} authoring={authoring} />
        </MobileCardActions>
      </>
    );
  };
}
