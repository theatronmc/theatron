import { useLocale } from "next-intl";

export function SourceLink() {
  const label = useLocale() === "it" ? "Codice sorgente" : "Source code";
  return (
    <a
      className="block text-sm underline underline-offset-4"
      href={process.env.NEXT_PUBLIC_COMMUNITY_SOURCE_URL}
      target="_blank"
      rel="noreferrer"
    >
      {label} · AGPL-3.0-only
    </a>
  );
}
