import { getRequestConfig } from "next-intl/server";
import { headers } from "next/headers";
import en from "./en.json";
import it from "./it.json";

export default getRequestConfig(async () => {
  const italian = (await headers()).get("accept-language")?.toLowerCase().startsWith("it");
  return { locale: italian ? "it" : "en", messages: italian ? it : en, timeZone: "UTC" };
});
