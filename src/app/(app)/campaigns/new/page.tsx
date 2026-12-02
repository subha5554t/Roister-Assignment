import type { Metadata } from "next";
import { CreateCampaignForm } from "@/components/campaigns/create-campaign-form";

export const metadata: Metadata = {
  title: "Create Campaign",
};

export default function NewCampaignPage() {
  return <CreateCampaignForm />;
}
