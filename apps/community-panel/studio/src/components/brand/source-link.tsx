import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { env } from "@/config/env";

/** @public */
export function SourceLink() {
  const t = useTranslations("SourceCode");
  return (
    <section className="max-w-2xl space-y-3 rounded-xl border p-5">
      <h2 className="font-semibold">{t("title")}</h2>
      <p className="text-sm">{t("description")}</p>
      <Button asChild>
        <a href={env.COMMUNITY_SOURCE_URL} target="_blank" rel="noreferrer">
          {t("action")}
        </a>
      </Button>
    </section>
  );
}
