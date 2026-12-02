ALTER TYPE "public"."customer_type" ADD VALUE 'export_cn';--> statement-breakpoint
ALTER TABLE "import_cost_profiles" ADD COLUMN "source_url" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "import_cost_profiles" ADD COLUMN "source_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "import_cost_profiles" ADD COLUMN "status" text DEFAULT 'verified' NOT NULL;--> statement-breakpoint
ALTER TABLE "import_cost_profiles" ADD COLUMN "verified_by" integer;--> statement-breakpoint
ALTER TABLE "import_cost_profiles" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD COLUMN "tier_prices" jsonb;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD COLUMN "lead_time_days" integer;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD COLUMN "tax_known" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD COLUMN "cost_source_type" text;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD COLUMN "cost_tax_known" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD COLUMN "cost_tax_included" boolean;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD COLUMN "lead_time_days" integer;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "required_date" date;--> statement-breakpoint
ALTER TABLE "import_cost_profiles" ADD CONSTRAINT "import_cost_profiles_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;