import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { Providers } from "@/lib/providers";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import "./fonts/plus-jakarta-sans.css";

export const metadata = { title: "Theatron Community", robots: { index: false, follow: false } };

export default async function Layout({ children }: Readonly<{ children: ReactNode }>) {
  const locale = await getLocale();
  return (
    <html lang={locale} className="dark">
      <body className="antialiased">
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
