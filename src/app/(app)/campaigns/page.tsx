import type { Metadata } from "next";
import { CampaignsDashboard } from "@/components/campaigns/campaigns-dashboard";

export const metadata: Metadata = {
  title: "Campaigns",
};

export default function CampaignsPage() {
  return <CampaignsDashboard />;
}
