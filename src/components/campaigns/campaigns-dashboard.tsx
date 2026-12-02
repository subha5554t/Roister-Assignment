"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertCircle,
  ExternalLink,
  Layers,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatusBadge } from "@/components/status-badge";
import { CampaignsPipelineTicker } from "@/components/campaigns/campaigns-pipeline-ticker";
import {
  canResumeCampaign,
  canStopCampaign,
  isRunningStatus,
  type CampaignStatus,
} from "@/lib/campaign-status";
import { formatDate, formatNumber } from "@/lib/format";

type CampaignListItem = {
  id: string;
  name: string;
  status: CampaignStatus;
  stage: string;
  leads: number;
  createdAt: string;
};

async function fetchCampaigns(): Promise<CampaignListItem[]> {
  const response = await fetch("/api/campaigns", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load campaigns");

  const body = (await response.json()) as { campaigns: CampaignListItem[] };
  return body.campaigns;
}

async function deleteCampaignRequest(id: string): Promise<void> {
  const response = await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
  if (response.ok) return;

  let message = "Failed to delete campaign";
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) message = body.error;
  } catch {
    // keep the default message
  }
  throw new Error(message);
}

/** Stop or resume a campaign. The server parks the job on the next tick. */
async function campaignActionRequest(
  id: string,
  action: "stop" | "resume",
): Promise<void> {
  const response = await fetch(`/api/campaigns/${id}/${action}`, { method: "POST" });
  if (response.ok) return;

  let message = `Failed to ${action} campaign`;
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) message = body.error;
  } catch {
    // keep the default message
  }
  throw new Error(message);
}

export function CampaignsDashboard() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pendingDelete, setPendingDelete] = useState<CampaignListItem | null>(null);

  const campaignsQuery = useQuery({
    queryKey: ["campaigns"],
    queryFn: fetchCampaigns,
    // A campaign that is mid-pipeline must not look frozen in an open tab.
    refetchInterval: (query) =>
      query.state.data?.some((campaign) => isRunningStatus(campaign.status)) ? 5_000 : false,
  });

  const deleteMutation = useMutation({
    mutationFn: deleteCampaignRequest,
    onSuccess: async () => {
      toast.success("Campaign deleted");
      setPendingDelete(null);
      await queryClient.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const actionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "stop" | "resume" }) =>
      campaignActionRequest(id, action),
    onSuccess: async (_data, variables) => {
      toast.success(variables.action === "stop" ? "Campaign stopping" : "Campaign resumed");
      await queryClient.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const campaigns = campaignsQuery.data ?? [];
  const runningIds = campaigns
    .filter((campaign) => isRunningStatus(campaign.status))
    .map((campaign) => campaign.id);
  const openCampaign = (id: string) => router.push(`/campaigns/${id}`);

  return (
    <div className="space-y-6">
      <CampaignsPipelineTicker campaignIds={runningIds} />

      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Campaigns</h1>
        <Button asChild>
          <Link href="/campaigns/new">
            <Plus className="size-4" aria-hidden="true" />
            Create Campaign
          </Link>
        </Button>
      </div>

      {campaignsQuery.isError ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-danger bg-danger/40 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 text-danger-foreground" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium text-danger-foreground">
                Couldn&apos;t load campaigns
              </p>
              <p className="mt-0.5 text-sm text-danger-foreground/80">
                {campaignsQuery.error instanceof Error
                  ? campaignsQuery.error.message
                  : "Please try again."}
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => void campaignsQuery.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}

      {campaignsQuery.isLoading ? (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="border-b bg-muted/50 px-4 py-3">
            <Skeleton className="h-4 w-64" />
          </div>
          <div className="divide-y">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-6 px-4 py-4">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-5 w-24 rounded-full" />
                <Skeleton className="h-4 w-24" />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {!campaignsQuery.isLoading && !campaignsQuery.isError && campaigns.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border bg-card px-6 py-16 text-center">
          <div className="flex size-11 items-center justify-center rounded-full bg-accent text-primary">
            <Layers className="size-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold">No campaigns yet</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Create your first campaign to import leads, score company and title fit, and
            export a qualified list.
          </p>
          <Button asChild size="lg" className="mt-5">
            <Link href="/campaigns/new">
              <Plus className="size-4" aria-hidden="true" />
              Create Campaign
            </Link>
          </Button>
        </div>
      ) : null}

      {campaigns.length > 0 ? (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead className="w-[42%] px-4 text-xs font-medium text-muted-foreground">
                  Campaign Name
                </TableHead>
                <TableHead className="w-[14%] px-4 text-xs font-medium text-muted-foreground">
                  Leads
                </TableHead>
                <TableHead className="w-[18%] px-4 text-xs font-medium text-muted-foreground">
                  Status
                </TableHead>
                <TableHead className="w-[20%] px-4 text-xs font-medium text-muted-foreground">
                  Created
                </TableHead>
                <TableHead className="w-[56px] px-2">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campaigns.map((campaign) => (
                <TableRow
                  key={campaign.id}
                  className="cursor-pointer focus-within:bg-muted/40"
                  onClick={() => openCampaign(campaign.id)}
                >
                  <TableCell className="px-4 py-3 font-medium">
                    <Link
                      href={`/campaigns/${campaign.id}`}
                      className="hover:underline"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {campaign.name}
                    </Link>
                  </TableCell>
                  <TableCell className="px-4 py-3 tabular-nums">
                    {formatNumber(campaign.leads)}
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <StatusBadge status={campaign.status} />
                  </TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">
                    {formatDate(campaign.createdAt)}
                  </TableCell>
                  <TableCell className="px-2 py-3 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Actions for ${campaign.name}`}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <MoreHorizontal className="size-4" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="w-44"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <DropdownMenuItem onSelect={() => openCampaign(campaign.id)}>
                          <ExternalLink className="size-4" aria-hidden="true" />
                          Open
                        </DropdownMenuItem>
                        {/* Stop/Resume only appear when the status supports the
                            action; the engine parks the job on the next tick. */}
                        {canStopCampaign(campaign.status) || canResumeCampaign(campaign.status) ? (
                          <DropdownMenuItem
                            disabled={actionMutation.isPending}
                            onSelect={() =>
                              actionMutation.mutate({
                                id: campaign.id,
                                action: canResumeCampaign(campaign.status) ? "resume" : "stop",
                              })
                            }
                          >
                            {canResumeCampaign(campaign.status) ? (
                              <Play className="size-4" aria-hidden="true" />
                            ) : (
                              <Pause className="size-4" aria-hidden="true" />
                            )}
                            {canResumeCampaign(campaign.status) ? "Resume" : "Stop"}
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => setPendingDelete(campaign)}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setPendingDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete campaign?</DialogTitle>
            <DialogDescription>
              {pendingDelete
                ? `“${pendingDelete.name}” and all of its leads, prompts and results will be permanently deleted.`
                : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPendingDelete(null)}
              disabled={deleteMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (pendingDelete) deleteMutation.mutate(pendingDelete.id);
              }}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete campaign"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
