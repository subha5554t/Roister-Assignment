import { sql } from "drizzle-orm";
import {
  bigserial,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * `bytea` is not exported by drizzle-orm 0.45's pg-core entrypoint, so define
 * the column type explicitly. Used only for the uploaded ICP PDF.
 */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const campaignStatusEnum = pgEnum("campaign_status", [
  "draft",
  "importing",
  "cleaning",
  "prompting",
  "company_fit",
  "title_fit",
  "finalizing",
  "paused",
  "stopping",
  "failed",
  "completed",
  "completed_with_errors",
]);

export const pipelineStageEnum = pgEnum("pipeline_stage", [
  "import",
  "clean",
  "company_fit",
  "title_fit",
  "finalize",
  "done",
]);

export const leadStatusEnum = pgEnum("lead_status", ["active", "dropped", "qualified"]);

export const fitVerdictEnum = pgEnum("fit_verdict", ["fit", "no_fit", "error"]);

export const dropReasonEnum = pgEnum("drop_reason", [
  "blank_email",
  "malformed_email",
  "duplicate_email",
  "company_no_fit",
  "title_no_fit",
  "personal_email",
  "domain_mismatch",
]);

export const fileKindEnum = pgEnum("file_kind", ["csv", "icp"]);

export const promptKindEnum = pgEnum("prompt_kind", ["company", "title"]);

export const promptSourceEnum = pgEnum("prompt_source", ["generated", "edited"]);

export const eventLevelEnum = pgEnum("event_level", ["info", "warn", "error"]);

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export type CampaignStats = {
  imported?: number;
  import_errors?: number;
  blank_email?: number;
  malformed_email?: number;
  duplicate_email?: number;
  after_cleaning?: number;
  company_fit?: number;
  company_no_fit?: number;
  company_errors?: number;
  title_fit?: number;
  title_no_fit?: number;
  title_errors?: number;
  personal_email?: number;
  domain_mismatch?: number;
  qualified?: number;
  unique_companies?: number;
  unique_titles?: number;
  companies_scored?: number;
  titles_scored?: number;
};

export type RawLeadRow = Record<string, string | null | undefined>;

// ---------------------------------------------------------------------------
// campaigns
// ---------------------------------------------------------------------------

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    status: campaignStatusEnum("status").notNull().default("draft"),
    stage: pipelineStageEnum("stage").notNull().default("import"),
    headerOrder: jsonb("header_order")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    icpText: text("icp_text"),
    totalRows: integer("total_rows").notNull().default(0),
    stats: jsonb("stats")
      .$type<CampaignStats>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    companyPromptVersion: integer("company_prompt_version"),
    titlePromptVersion: integer("title_prompt_version"),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true, mode: "date" }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true, mode: "date" }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("campaigns_status_idx").on(table.status),
    index("campaigns_created_at_idx").on(table.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// campaign_files
// ---------------------------------------------------------------------------

export const campaignFiles = pgTable(
  "campaign_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    kind: fileKindEnum("kind").notNull(),
    filename: text("filename").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    rowCount: integer("row_count"),
    bytes: bytea("bytes"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("campaign_files_campaign_kind_idx").on(table.campaignId, table.kind),
    index("campaign_files_campaign_idx").on(table.campaignId),
  ],
);

// ---------------------------------------------------------------------------
// leads
// ---------------------------------------------------------------------------

export const leads = pgTable(
  "leads",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    rowIndex: integer("row_index").notNull(),
    raw: jsonb("raw").$type<RawLeadRow>().notNull(),

    emailRaw: text("email_raw"),
    emailNorm: text("email_norm"),
    emailDomain: text("email_domain"),
    emailLabel: text("email_label"),

    firstNameRaw: text("first_name_raw"),
    lastNameRaw: text("last_name_raw"),
    titleRaw: text("title_raw"),
    titleKey: text("title_key"),

    companyNameRaw: text("company_name_raw"),
    companyKey: text("company_key"),
    companyDomain: text("company_domain"),
    companyLabel: text("company_label"),

    status: leadStatusEnum("status").notNull().default("active"),
    dropReason: dropReasonEnum("drop_reason"),
    dropDetail: text("drop_detail"),

    companyFit: fitVerdictEnum("company_fit"),
    titleFit: fitVerdictEnum("title_fit"),
    companyFitReason: text("company_fit_reason"),
    titleFitReason: text("title_fit_reason"),

    firstNameClean: text("first_name_clean"),
    lastNameClean: text("last_name_clean"),
    companyNameClean: text("company_name_clean"),

    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("leads_campaign_row_idx").on(table.campaignId, table.rowIndex),
    index("leads_campaign_status_idx").on(table.campaignId, table.status),
    index("leads_campaign_company_idx").on(table.campaignId, table.companyKey),
    index("leads_campaign_title_idx").on(table.campaignId, table.titleKey),
    index("leads_campaign_email_idx").on(table.campaignId, table.emailNorm),
    index("leads_campaign_company_fit_idx").on(table.campaignId, table.companyFit),
    index("leads_campaign_title_fit_idx").on(table.campaignId, table.titleFit),
  ],
);

// ---------------------------------------------------------------------------
// company_fit_results / title_fit_results
// ---------------------------------------------------------------------------

export const companyFitResults = pgTable(
  "company_fit_results",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    promptVersion: integer("prompt_version").notNull(),
    companyKey: text("company_key").notNull(),
    verdict: fitVerdictEnum("verdict").notNull(),
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ columns: [table.campaignId, table.promptVersion, table.companyKey] }),
    index("company_fit_results_campaign_verdict_idx").on(
      table.campaignId,
      table.promptVersion,
      table.verdict,
    ),
  ],
);

export const titleFitResults = pgTable(
  "title_fit_results",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    promptVersion: integer("prompt_version").notNull(),
    titleKey: text("title_key").notNull(),
    verdict: fitVerdictEnum("verdict").notNull(),
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ columns: [table.campaignId, table.promptVersion, table.titleKey] }),
    index("title_fit_results_campaign_verdict_idx").on(
      table.campaignId,
      table.promptVersion,
      table.verdict,
    ),
  ],
);

// ---------------------------------------------------------------------------
// prompts
// ---------------------------------------------------------------------------

export const prompts = pgTable(
  "prompts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    kind: promptKindEnum("kind").notNull(),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    source: promptSourceEnum("source").notNull().default("generated"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("prompts_campaign_kind_version_idx").on(
      table.campaignId,
      table.kind,
      table.version,
    ),
    index("prompts_campaign_kind_idx").on(table.campaignId, table.kind),
  ],
);

// ---------------------------------------------------------------------------
// import_errors
// ---------------------------------------------------------------------------

export const importErrors = pgTable(
  "import_errors",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    rowIndex: integer("row_index").notNull(),
    message: text("message").notNull(),
    excerpt: text("excerpt"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("import_errors_campaign_row_idx").on(table.campaignId, table.rowIndex)],
);

// ---------------------------------------------------------------------------
// job_events
// ---------------------------------------------------------------------------

export const jobEvents = pgTable(
  "job_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    ts: timestamp("ts", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    level: eventLevelEnum("level").notNull().default("info"),
    stage: pipelineStageEnum("stage"),
    message: text("message").notNull(),
    meta: jsonb("meta")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (table) => [index("job_events_campaign_ts_idx").on(table.campaignId, table.ts)],
);

// ---------------------------------------------------------------------------
// app_settings
// ---------------------------------------------------------------------------

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type Campaign = typeof campaigns.$inferSelect;
export type NewCampaign = typeof campaigns.$inferInsert;
export type CampaignFile = typeof campaignFiles.$inferSelect;
export type NewCampaignFile = typeof campaignFiles.$inferInsert;
export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type CompanyFitResult = typeof companyFitResults.$inferSelect;
export type NewCompanyFitResult = typeof companyFitResults.$inferInsert;
export type TitleFitResult = typeof titleFitResults.$inferSelect;
export type NewTitleFitResult = typeof titleFitResults.$inferInsert;
export type Prompt = typeof prompts.$inferSelect;
export type NewPrompt = typeof prompts.$inferInsert;
export type ImportError = typeof importErrors.$inferSelect;
export type JobEvent = typeof jobEvents.$inferSelect;
