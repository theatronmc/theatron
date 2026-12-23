import Image from "next/image";
import { theatronWordmark as wordmark } from "@/components/ui/assets";
import { cn } from "@/components/ui/utils";

export function Wordmark({
  height = 28,
  className,
  priority = false,
}: Readonly<{
  height?: number;
  className?: string;
  priority?: boolean;
}>) {
  return (
    <Image
      src={wordmark}
      width={Math.round((height * 600) / 207)}
      height={height}
      loading="eager"
      alt="Theatron"
      draggable={false}
      style={{ height, width: "auto" }}
      fetchPriority={priority ? "high" : "auto"}
      className={cn("w-auto select-none", className)}
    />
  );
}
