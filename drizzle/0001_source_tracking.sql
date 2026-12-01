ALTER TABLE "purchase_prices" ADD COLUMN "source_type" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD COLUMN "source_url" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD COLUMN "retrieved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD COLUMN "cost_from_web" boolean DEFAULT false NOT NULL;