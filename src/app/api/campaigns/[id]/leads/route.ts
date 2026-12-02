import { NextResponse } from "next/server";
import { z } from "zod";
import { and, count, eq, ilike, or } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { leads, prompts } from "@/server/db/schema";
import { jsonNoStore, notFoundError, serverError } from "@/lib/http";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

const PAGE_SIZE = 50;

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  companyFit: z.enum(["fit", "no_fit", "error"]).optional(),
  titleFit: z.enum(["fit", "no_fit", "error"]).optional(),
  status: z.enum(["active", "dropped", "qualified"]).optional(),
  search: z.string().trim().max(200).optional(),
});

/**
 * Server-paginated leads table.
 *
 * The filters are applied in SQL, so a 30k-row campaign returns only the 50
 * rows the page needs. The join to the fit results is keyed on the campaign
 * *and* the unit key, otherwise the two result tables would multiply the lead
 * rows.
 */
export async function GET(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    page: url.searchParams.get("page") ?? undefined,
    companyFit: url.searchParams.get("companyFit") ?? undefined,
    titleFit: url.searchParams.get("titleFit") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const { page, companyFit, titleFit, status, search } = parsed.data;

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

    const filters = [eq(leads.campaignId, id)];
    if (companyFit) filters.push(eq(leads.companyFit, companyFit));
    if (titleFit) filters.push(eq(leads.titleFit, titleFit));
    if (status) filters.push(eq(leads.status, status));
    if (search) {
      const pattern = `%${search}%`;
      const searchFilter = or(
        ilike(leads.emailRaw, pattern),
        ilike(leads.companyNameRaw, pattern),
        ilike(leads.titleRaw, pattern),
      );
      if (searchFilter) filters.push(searchFilter);
    }

    const where = and(...filters);

    const [rows, totals] = await Promise.all([
      db
        .select({
          id: leads.id,
          rowIndex: leads.rowIndex,
          email: leads.emailRaw,
          firstName: leads.firstNameClean,
          firstNameRaw: leads.firstNameRaw,
          lastName: leads.lastNameClean,
          lastNameRaw: leads.lastNameRaw,
          title: leads.titleRaw,
          companyName: leads.companyNameClean,
          companyNameRaw: leads.companyNameRaw,
          companyDomain: leads.companyDomain,
          companyFit: leads.companyFit,
          titleFit: leads.titleFit,
          companyFitReason: leads.companyFitReason,
          titleFitReason: leads.titleFitReason,
          status: leads.status,
          dropReason: leads.dropReason,
          dropDetail: leads.dropDetail,
        })
        .from(leads)
        .where(where)
        .orderBy(leads.rowIndex)
        .limit(PAGE_SIZE)
        .offset((page - 1) * PAGE_SIZE),
      db
        .select({ total: count() })
        .from(leads)
        .where(where),
    ]);

    const total = Number(totals[0]?.total ?? 0);

    // The prompt versions that produced this list (spec section 8): the
    // campaign remembers the version each fit stage ran with, and the source
    // says whether the user generated or edited it.
    const usedRows = await db
      .select({
        kind: prompts.kind,
        version: prompts.version,
        source: prompts.source,
        content: prompts.content,
      })
      .from(prompts)
      .where(
        and(
          eq(prompts.campaignId, id),
          // The kind and the version have to match together: the company and
          // the title prompt can sit on the same version number.
          or(
            and(
              eq(prompts.kind, "company"),
              eq(prompts.version, campaign.companyPromptVersion ?? -1),
            ),
            and(eq(prompts.kind, "title"), eq(prompts.version, campaign.titlePromptVersion ?? -1)),
          ),
        ),
      );

    const promptsUsed = {
      company: usedRows.find((row) => row.kind === "company") ?? null,
      title: usedRows.find((row) => row.kind === "title") ?? null,
    };

    return jsonNoStore({
      leads: rows,
      page,
      pageSize: PAGE_SIZE,
      total,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      promptsUsed,
    });
  } catch (error) {
    return serverError("Failed to load leads", error);
  }
}
