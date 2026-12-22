"use client";

import type { ComponentProps } from "react";
import { useTranslations } from "next-intl";
import { DialogContent as SharedDialogContent } from "@apeyron-engineering/shared-components/dialog";

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@apeyron-engineering/shared-components/dialog";

export function DialogContent(props: ComponentProps<typeof SharedDialogContent>) {
  const t = useTranslations("SharedDialog");
  return <SharedDialogContent closeLabel={t("close")} {...props} />;
}
