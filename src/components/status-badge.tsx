import { Badge } from "@/components/ui/badge";
import { statusLabel, statusTone, type StatusTone } from "@/lib/campaign-status";
import { cn } from "@/lib/utils";

const TONE_CLASSES: Record<StatusTone, string> = {
  success: "bg-success text-success-foreground",
  processing: "bg-processing text-processing-foreground",
  warning: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  danger: "bg-danger text-danger-foreground",
  neutral: "bg-muted text-muted-foreground",
};

export function StatusBadge({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        "h-6 rounded-full border-transparent px-2.5 text-xs font-medium",
        TONE_CLASSES[statusTone(status)],
        className,
      )}
    >
      {statusLabel(status)}
    </Badge>
  );
}
