import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const FIT_TONE: Record<string, string> = {
  fit: "bg-success text-success-foreground",
  "no_fit": "bg-danger text-danger-foreground",
  error: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
};

export function FitBadge({
  verdict,
  reason,
  className,
}: {
  verdict: "fit" | "no_fit" | "error";
  reason?: string;
  className?: string;
}) {
  const label = verdict === "fit" ? "Fit" : verdict === "no_fit" ? "No Fit" : "Error";

  return (
    <Badge
      variant="secondary"
      className={cn(
        "h-6 rounded-full border-transparent px-2.5 text-xs font-medium",
        FIT_TONE[verdict],
        className,
      )}
      // The reason explains the verdict; it is only useful on hover.
      title={reason}
    >
      {label}
    </Badge>
  );
}
