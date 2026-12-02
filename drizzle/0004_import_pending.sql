CREATE TABLE "import_pending" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch" text NOT NULL,
	"row_no" integer NOT NULL,
	"values" jsonb NOT NULL,
	"errors" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "import_pending" ADD CONSTRAINT "import_pending_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_pending_status_idx" ON "import_pending" USING btree ("status","batch");