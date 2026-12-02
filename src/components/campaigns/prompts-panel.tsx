"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, Pencil, RotateCcw, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { OUTPUT_CONTRACT } from "@/core/prompt-contract";

/**
 * The Prompts tab.
 *
 * A campaign has exactly two reusable instructions: one for company fit and
 * one for title fit (`docs/PROMPTS.md` §1). Both are generated from the ICP,
 * both can be edited, and every edit creates a new version so the history
 * stays auditable and the fit cache stays keyed by the version that produced
 * it.
 *
 * The user edits the instruction text only. The output contract is appended
 * by the server and is shown read-only underneath the editor.
 */

type PromptKind = "company" | "title";

type PromptRow = {
  id: string;
  kind: PromptKind;
  version: number;
  content: string;
  source: "generated" | "edited";
  createdAt: string;
};

type PromptsResponse = {
  campaignId: string;
  prompts: PromptRow[];
  /** The versions the campaign is currently scored with. */
  inUse: Record<PromptKind, number | null>;
};

const MAX_LENGTH = 20_000;

const TITLES: Record<PromptKind, string> = {
  company: "Company-Fit Prompt",
  title: "Title-Fit Prompt",
};

async function fetchPrompts(campaignId: string): Promise<PromptsResponse> {
  const response = await fetch(`/api/campaigns/${campaignId}/prompts`, { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the prompts.");
  return (await response.json()) as PromptsResponse;
}

function latestByKind(rows: readonly PromptRow[]): Record<PromptKind, PromptRow | null> {
  const latest: Record<PromptKind, PromptRow | null> = { company: null, title: null };
  for (const row of rows) {
    const current = latest[row.kind];
    if (!current || row.version > current.version) latest[row.kind] = row;
  }
  return latest;
}

export function PromptsPanel({ campaignId }: { campaignId: string }) {
  const queryClient = useQueryClient();
  const router = useRouter();

  const [editing, setEditing] = useState<PromptKind | null>(null);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState<PromptKind | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The copy indicator is a timer; it must not fire after the panel is gone.
  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const query = useQuery({
    queryKey: ["campaign", campaignId, "prompts"],
    queryFn: () => fetchPrompts(campaignId),
  });

  const latest = latestByKind(query.data?.prompts ?? []);
  const inUse = query.data?.inUse ?? { company: null, title: null };

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["campaign", campaignId] });
    // The status badge and the stepper are server-rendered.
    router.refresh();
  };

  const save = useMutation({
    mutationFn: async (input: { kind: PromptKind; content: string }) => {
      const response = await fetch(`/api/campaigns/${campaignId}/prompts`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error("Could not save the prompt.");
      return (await response.json()) as { kind: PromptKind; version: number };
    },
    onSuccess: async (result) => {
      setEditing(null);
      toast.success(`${TITLES[result.kind]} saved as v${result.version}`);
      await refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const regenerate = useMutation({
    mutationFn: async (kind: PromptKind) => {
      const response = await fetch(`/api/campaigns/${campaignId}/prompts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      if (!response.ok) throw new Error("Could not regenerate the prompt.");
      return (await response.json()) as {
        kind: PromptKind;
        version: number;
        versions: Record<PromptKind, number>;
      };
    },
    onSuccess: async (result) => {
      setEditing(null);
      toast.success(
        `${TITLES[result.kind]} regenerated as v${result.version} (company v${result.versions.company}, title v${result.versions.title})`,
      );
      await refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const rerun = useMutation({
    mutationFn: async (input: { kind: PromptKind; content?: string }) => {
      // "Save & re-run" is one request: the server stores the edit and resets
      // the campaign in the same transaction, so a failure cannot leave a
      // saved version behind that the campaign does not use.
      const response = await fetch(`/api/campaigns/${campaignId}/rerun`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          input.content === undefined
            ? { kind: input.kind }
            : { kind: input.kind, content: input.content },
        ),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not re-run the campaign.");
      }
      return (await response.json()) as { kind: PromptKind; promptVersion: number };
    },
    onSuccess: async (result) => {
      setEditing(null);
      toast.success(`Re-running the campaign with the ${result.kind}-fit prompt v${result.promptVersion}`);
      await refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const copy = async (kind: PromptKind, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(kind);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 1_500);
    } catch {
      toast.error("The clipboard is not available in this browser.");
    }
  };

  if (query.isLoading) {
    return (
      <div className="rounded-lg border bg-card p-4">
        <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <p className="rounded-lg border border-danger bg-danger/40 px-4 py-3 text-sm" role="alert">
        {query.error instanceof Error ? query.error.message : "Could not load the prompts."}
      </p>
    );
  }

  const hasAny = latest.company !== null || latest.title !== null;

  if (!hasAny) {
    return (
      <div className="rounded-lg border bg-card px-6 py-12 text-center">
        <h2 className="text-sm font-semibold">No prompts yet</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          Company-fit and title-fit prompts are generated from the ICP once the CSV import completes.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {(["company", "title"] as const).map((kind) => {
        const prompt = latest[kind];
        if (!prompt) return null;

        const isEditing = editing === kind;
        const busy =
          save.isPending || regenerate.isPending || rerun.isPending;

        return (
          <section key={kind} className="rounded-lg border bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
              <h2 className="text-sm font-semibold">{TITLES[kind]}</h2>
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                v{prompt.version} · {prompt.source}
              </span>
              {inUse[kind] === prompt.version ? (
                <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-xs text-success">
                  in use
                </span>
              ) : inUse[kind] === null ? null : (
                <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                  the campaign still uses v{inUse[kind]}
                </span>
              )}

              <div className="ml-auto flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void copy(kind, prompt.content)}
                  aria-label={`Copy the ${kind === "company" ? "company" : "title"}-fit prompt`}
                >
                  {copied === kind ? (
                    <Check className="size-4 text-success" aria-hidden="true" />
                  ) : (
                    <Copy className="size-4" aria-hidden="true" />
                  )}
                </Button>

                {!isEditing ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditing(kind);
                      setDraft(prompt.content);
                    }}
                  >
                    <Pencil className="size-4" aria-hidden="true" />
                    Edit
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="space-y-3 p-4">
              {isEditing ? (
                <>
                  <Textarea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    rows={12}
                    maxLength={MAX_LENGTH}
                    className="font-mono text-xs leading-relaxed"
                    aria-label={`${TITLES[kind]} text`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {draft.length.toLocaleString("en-US")} / {MAX_LENGTH.toLocaleString("en-US")}{" "}
                      characters
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => setEditing(null)}
                      >
                        <X className="size-4" aria-hidden="true" />
                        Cancel
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy || draft.trim().length === 0}
                        onClick={() => save.mutate({ kind, content: draft.trim() })}
                      >
                        <Save className="size-4" aria-hidden="true" />
                        Save
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy || draft.trim().length === 0}
                        onClick={() => rerun.mutate({ kind, content: draft.trim() })}
                      >
                        {rerun.isPending ? (
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <RotateCcw className="size-4" aria-hidden="true" />
                        )}
                        Save & re-run
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-xs leading-relaxed">
                  {prompt.content}
                </pre>
              )}

              {!isEditing ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => regenerate.mutate(kind)}
                  >
                    {regenerate.isPending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="size-4" aria-hidden="true" />
                    )}
                    Reset to generated
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => rerun.mutate({ kind })}
                  >
                    {rerun.isPending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="size-4" aria-hidden="true" />
                    )}
                    Re-run with this prompt
                  </Button>
                </div>
              ) : null}

              {/* The output contract is appended by the server: it is shown
                  muted and read-only, and the user cannot delete it. */}
              <div className="rounded-md border bg-muted/20 px-3 py-2">
                <p className="text-xs font-medium text-muted-foreground">
                  Output contract (added by the server - cannot be edited)
                </p>
                <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                  {OUTPUT_CONTRACT}
                </pre>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
