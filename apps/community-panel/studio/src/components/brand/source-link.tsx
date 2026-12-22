import { useLocale } from "next-intl";
import { env } from "@/config/env";

export function SourceLink() {
  const label = useLocale() === "it" ? "Codice sorgente" : "Source code";
  return (
    <a
      className="block text-sm underline underline-offset-4"
      href={env.COMMUNITY_SOURCE_URL}
      target="_blank"
      rel="noreferrer"
    >
      {label} · AGPL-3.0-only
    </a>
  );
}
