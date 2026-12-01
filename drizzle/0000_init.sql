CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'importing', 'cleaning', 'prompting', 'company_fit', 'title_fit', 'finalizing', 'paused', 'stopping', 'failed', 'completed', 'completed_with_errors');--> statement-breakpoint
CREATE TYPE "public"."drop_reason" AS ENUM('blank_email', 'malformed_email', 'duplicate_email', 'company_no_fit', 'title_no_fit', 'personal_email', 'domain_mismatch');--> statement-breakpoint
CREATE TYPE "public"."event_level" AS ENUM('info', 'warn', 'error');--> statement-breakpoint
CREATE TYPE "public"."file_kind" AS ENUM('csv', 'icp');--> statement-breakpoint
CREATE TYPE "public"."fit_verdict" AS ENUM('fit', 'no_fit', 'error');--> statement-breakpoint
CREATE TYPE "public"."lead_status" AS ENUM('active', 'dropped', 'qualified');--> statement-breakpoint
CREATE TYPE "public"."pipeline_stage" AS ENUM('import', 'clean', 'company_fit', 'title_fit', 'finalize', 'done');--> statement-breakpoint
CREATE TYPE "public"."prompt_kind" AS ENUM('company', 'title');--> statement-breakpoint
CREATE TYPE "public"."prompt_source" AS ENUM('generated', 'edited');--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" "file_kind" NOT NULL,
	"filename" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"row_count" integer,
	"bytes" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" "campaign_status" DEFAULT 'draft' NOT NULL,
	"stage" "pipeline_stage" DEFAULT 'import' NOT NULL,
	"header_order" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"icp_text" text,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"company_prompt_version" integer,
	"title_prompt_version" integer,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "company_fit_results" (
	"campaign_id" uuid NOT NULL,
	"prompt_version" integer NOT NULL,
	"company_key" text NOT NULL,
	"verdict" "fit_verdict" NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_fit_results_campaign_id_prompt_version_company_key_pk" PRIMARY KEY("campaign_id","prompt_version","company_key")
);
--> statement-breakpoint
CREATE TABLE "import_errors" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"row_index" integer NOT NULL,
	"message" text NOT NULL,
	"excerpt" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"level" "event_level" DEFAULT 'info' NOT NULL,
	"stage" "pipeline_stage",
	"message" text NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"row_index" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"email_raw" text,
	"email_norm" text,
	"email_domain" text,
	"email_label" text,
	"first_name_raw" text,
	"last_name_raw" text,
	"title_raw" text,
	"title_key" text,
	"company_name_raw" text,
	"company_key" text,
	"company_domain" text,
	"company_label" text,
	"status" "lead_status" DEFAULT 'active' NOT NULL,
	"drop_reason" "drop_reason",
	"drop_detail" text,
	"company_fit" "fit_verdict",
	"title_fit" "fit_verdict",
	"company_fit_reason" text,
	"title_fit_reason" text,
	"first_name_clean" text,
	"last_name_clean" text,
	"company_name_clean" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" "prompt_kind" NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"source" "prompt_source" DEFAULT 'generated' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_fit_results" (
	"campaign_id" uuid NOT NULL,
	"prompt_version" integer NOT NULL,
	"title_key" text NOT NULL,
	"verdict" "fit_verdict" NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_fit_results_campaign_id_prompt_version_title_key_pk" PRIMARY KEY("campaign_id","prompt_version","title_key")
);
--> statement-breakpoint
ALTER TABLE "campaign_files" ADD CONSTRAINT "campaign_files_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_fit_results" ADD CONSTRAINT "company_fit_results_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_errors" ADD CONSTRAINT "import_errors_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_events" ADD CONSTRAINT "job_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_fit_results" ADD CONSTRAINT "title_fit_results_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_files_campaign_kind_idx" ON "campaign_files" USING btree ("campaign_id","kind");--> statement-breakpoint
CREATE INDEX "campaign_files_campaign_idx" ON "campaign_files" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "campaigns_status_idx" ON "campaigns" USING btree ("status");--> statement-breakpoint
CREATE INDEX "campaigns_created_at_idx" ON "campaigns" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "company_fit_results_campaign_verdict_idx" ON "company_fit_results" USING btree ("campaign_id","prompt_version","verdict");--> statement-breakpoint
CREATE INDEX "import_errors_campaign_row_idx" ON "import_errors" USING btree ("campaign_id","row_index");--> statement-breakpoint
CREATE INDEX "job_events_campaign_ts_idx" ON "job_events" USING btree ("campaign_id","ts");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_campaign_row_idx" ON "leads" USING btree ("campaign_id","row_index");--> statement-breakpoint
CREATE INDEX "leads_campaign_status_idx" ON "leads" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "leads_campaign_company_idx" ON "leads" USING btree ("campaign_id","company_key");--> statement-breakpoint
CREATE INDEX "leads_campaign_title_idx" ON "leads" USING btree ("campaign_id","title_key");--> statement-breakpoint
CREATE INDEX "leads_campaign_email_idx" ON "leads" USING btree ("campaign_id","email_norm");--> statement-breakpoint
CREATE INDEX "leads_campaign_company_fit_idx" ON "leads" USING btree ("campaign_id","company_fit");--> statement-breakpoint
CREATE INDEX "leads_campaign_title_fit_idx" ON "leads" USING btree ("campaign_id","title_fit");--> statement-breakpoint
CREATE UNIQUE INDEX "prompts_campaign_kind_version_idx" ON "prompts" USING btree ("campaign_id","kind","version");--> statement-breakpoint
CREATE INDEX "prompts_campaign_kind_idx" ON "prompts" USING btree ("campaign_id","kind");--> statement-breakpoint
CREATE INDEX "title_fit_results_campaign_verdict_idx" ON "title_fit_results" USING btree ("campaign_id","prompt_version","verdict");