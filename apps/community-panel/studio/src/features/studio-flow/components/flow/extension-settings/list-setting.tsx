import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export type SettingsT = ReturnType<typeof useTranslations<"ExtGraphSettings">>;

export const SETTING_LIST_PAGE_SIZE = 10;
const actionStyle =
  "h-auto min-h-11 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]";

/** Invoked synchronously by the bounded inspector visitor, including its visible item traversal. */
export function renderSettingList({
  current,
  label,
  hint,
  disabled,
  maximum,
  pageIndex,
  onPage,
  emptyItem,
  renderItem,
  change,
  t,
}: {
  t: SettingsT;
  current: unknown;
  label: string;
  hint: ReactNode;
  disabled: boolean;
  maximum: number;
  pageIndex: number;
  onPage: (page: number) => void;
  emptyItem: () => unknown;
  change: (value: unknown) => void;
  renderItem: (
    item: unknown,
    index: number,
    change: (value: unknown) => void,
  ) => ReactNode;
}): ReactNode {
  const items = Array.isArray(current) ? current : [];
  const malformed = current !== undefined && !Array.isArray(current);
  const page = Math.min(
    pageIndex,
    Math.max(0, Math.ceil(items.length / SETTING_LIST_PAGE_SIZE) - 1),
  );
  const start = page * SETTING_LIST_PAGE_SIZE;
  return (
    <fieldset className="border-border min-w-0 space-y-3 rounded-xs border p-3">
      <legend className="max-w-full px-1 text-sm font-medium [overflow-wrap:anywhere]">
        {label}
      </legend>
      {hint}
      {malformed ? (
        <p role="alert">
          {t("listUnreadable")}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {t("listCount", { count: items.length, max: maximum })}
          </p>
          {items
            .slice(start, start + SETTING_LIST_PAGE_SIZE)
            .map((item, offset) => (
              <div
                key={start + offset}
                className="border-border space-y-2 border-t pt-3"
              >
                {renderItem(item, start + offset, (next) => {
                  const copy = [...items];
                  copy[start + offset] = next;
                  change(copy);
                })}
                <Button
                  className={actionStyle}
                  variant="ghost"
                  disabled={disabled}
                  onClick={() =>
                    change(items.filter((_, index) => index !== start + offset))
                  }
                >
                  {t("removeItem", { index: start + offset + 1 })}
                </Button>
              </div>
            ))}
          {items.length > SETTING_LIST_PAGE_SIZE && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                className={actionStyle}
                variant="outline"
                disabled={page === 0}
                onClick={() => onPage(page - 1)}
              >
                {t("previousItems")}
              </Button>
              <span className="text-sm">
                {t("range", {
                  from: start + 1,
                  to: Math.min(start + SETTING_LIST_PAGE_SIZE, items.length),
                  total: items.length,
                })}
              </span>
              <Button
                className={actionStyle}
                variant="outline"
                disabled={start + SETTING_LIST_PAGE_SIZE >= items.length}
                onClick={() => onPage(page + 1)}
              >
                {t("nextItems")}
              </Button>
            </div>
          )}
          <Button
            className={actionStyle}
            variant="outline"
            disabled={disabled || items.length >= maximum}
            onClick={() => {
              change([...items, emptyItem()]);
              onPage(Math.floor(items.length / SETTING_LIST_PAGE_SIZE));
            }}
          >
            {t("addItem", { label })}
          </Button>
        </>
      )}
      {(current === undefined || malformed) && (
        <Button
          className={actionStyle}
          variant="outline"
          disabled={disabled}
          onClick={() => change([])}
        >
          {malformed ? t("replaceList") : t("useEmptyList")}
        </Button>
      )}
    </fieldset>
  );
}
