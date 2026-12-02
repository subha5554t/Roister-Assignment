import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export function StatCard({
  label,
  value,
  tone = "default",
  className,
}: {
  label: string;
  value: number | string;
  tone?: "default" | "success";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border bg-card px-4 py-3",
        tone === "success" && "border-success bg-success/60",
        className,
      )}
    >
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tracking-tight tabular-nums">
        {typeof value === "number" ? formatNumber(value) : value}
      </p>
    </div>
  );
}
