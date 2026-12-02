import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Create Campaign",
};

export default function NewCampaignPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Create Campaign</h1>
      <div className="rounded-lg border bg-card px-6 py-12 text-center">
        <h2 className="text-sm font-semibold">Upload form coming next</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          This screen will accept the leads CSV and ICP PDF, then start the import.
        </p>
      </div>
    </div>
  );
}
