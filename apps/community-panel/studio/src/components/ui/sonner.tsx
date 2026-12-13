"use client"

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      // Match the app bar exactly: the toast wears `.glass` for the SAME backdrop blur, and its fill
      // is the shared `--glass-bg` token. Sonner paints the background from `--normal-bg` (an
      // unlayered rule that outranks the `.glass` utility), so the class supplies only the blur while
      // the var supplies the fill — together they reproduce the bar's frosted surface.
      toastOptions={{ classNames: { toast: "glass" } }}
      // On a phone the toaster stack sits at the bottom, where the fixed bottom nav (~58px) lives —
      // default-offset toasts would land on top of it. Lift the mobile stack clear of the bar; the
      // desktop offset (no bottom nav there) keeps sonner's default.
      mobileOffset={{ bottom: "80px" }}
      style={
        {
          "--normal-bg": "var(--glass-bg)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "transparent",
          "--border-radius": "9999px",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
