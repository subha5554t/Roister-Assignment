import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "overview", label: "Overview", suffix: "" },
  { key: "prompts", label: "Prompts", suffix: "?tab=prompts" },
  { key: "files", label: "Files", suffix: "?tab=files" },
  { key: "leads", label: "Leads", suffix: "?tab=leads" },
] as const;

export function CampaignTabs({
  campaignId,
  active,
}: {
  campaignId: string;
  active: string;
}) {
  return (
    <nav aria-label="Campaign sections" className="flex gap-6 border-b border-border">
      {TABS.map((tab) => {
        const isActive = active === tab.key;
        return (
          <Link
            key={tab.key}
            href={`/campaigns/${campaignId}${tab.suffix}`}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 pb-2.5 text-sm font-medium transition-colors",
              isActive
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
