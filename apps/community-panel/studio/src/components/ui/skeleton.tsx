import { cn } from "@/components/ui/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("bg-accent animate-pulse rounded-xs motion-reduce:animate-none", className)}
      {...props}
    />
  );
}

function SkeletonLine({ className, ...props }: React.ComponentProps<"div">) {
  return <Skeleton data-variant="line" aria-hidden className={cn("h-4 w-full rounded-xs", className)} {...props} />;
}

function SkeletonBlock({ className, ...props }: React.ComponentProps<"div">) {
  return <Skeleton data-variant="block" aria-hidden className={cn("h-24 w-full rounded-sm", className)} {...props} />;
}

function SkeletonCard({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton-card"
      aria-hidden
      className={cn("bg-surface flex flex-col gap-4 rounded-md p-5", className)}
      {...props}
    >
      <div className="flex items-center gap-3">
        <Skeleton className="size-control-md shrink-0 rounded-sm" />
        <SkeletonLine className="h-5 w-1/2" />
      </div>
      <div className="flex flex-col gap-2">
        <SkeletonLine />
        <SkeletonLine className="w-4/5" />
      </div>
    </div>
  );
}

function SkeletonTableRow({
  avatar = false,
  columns = 3,
  className,
  ...props
}: React.ComponentProps<"div"> & { avatar?: boolean; columns?: number }) {
  return (
    <div
      data-slot="skeleton-table-row"
      aria-hidden
      className={cn("flex items-center gap-4 px-4", avatar ? "h-14" : "h-10", className)}
      {...props}
    >
      {avatar ? <Skeleton className="size-9 shrink-0 rounded-full" /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <SkeletonLine className={avatar ? "h-3.5 w-2/5" : "h-3.5 w-3/5"} />
        {avatar ? <SkeletonLine className="h-3 w-1/4" /> : null}
      </div>
      {Array.from({ length: columns }, (_, index) => (
        <SkeletonLine key={index} className="h-3.5 w-20 shrink-0 max-sm:hidden" />
      ))}
    </div>
  );
}

export { Skeleton, SkeletonLine, SkeletonBlock, SkeletonCard, SkeletonTableRow };
