import { desktopMessages } from "./app/login/desktop-messages";
import { getRequestConfig } from "next-intl/server";
import { headers } from "next/headers";
import en from "./en.json";
import it from "./it.json";

export default getRequestConfig(async () => {
  const italian = (await headers()).get("accept-language")?.toLowerCase().startsWith("it");
  const locale = italian ? "it" : "en";
  const messages = { ...(italian ? it : en), DesktopLogin: desktopMessages[locale] };
  return { locale, messages, timeZone: "UTC" };
});
