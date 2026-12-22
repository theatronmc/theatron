"use client";

import { useTranslations } from "next-intl";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function QuestObjectiveModeTabs({
  value,
  onChange,
  fullWidth = false,
}: Readonly<{
  value?: "any-order" | "sequential";
  onChange: (value: "any-order" | "sequential") => void;
  fullWidth?: boolean;
}>) {
  const t = useTranslations("QuestObjectiveModeTabs");
  return (
    <Tabs
      value={value ?? "any-order"}
      className={fullWidth ? "w-full" : "shrink-0"}
      onValueChange={(mode) => {
        if (mode === "any-order" || mode === "sequential") onChange(mode);
      }}
    >
      <TabsList aria-label={t("aria")} className={fullWidth ? "w-full" : undefined}>
        <TabsTrigger value="any-order">{t("anyOrder")}</TabsTrigger>
        <TabsTrigger value="sequential">{t("sequential")}</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
