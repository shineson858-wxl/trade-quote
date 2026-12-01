CREATE TYPE "public"."currency" AS ENUM('VND', 'USD', 'CNY');--> statement-breakpoint
CREATE TYPE "public"."customer_type" AS ENUM('domestic', 'export', 'epe');--> statement-breakpoint
CREATE TYPE "public"."deal_status" AS ENUM('quoted', 'won');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('draft', 'pending_approval', 'rejected', 'approved', 'finalized', 'won', 'lost');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('sales', 'buyer', 'manager', 'finance', 'admin');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('open', 'done');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" integer,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brands" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	CONSTRAINT "brands_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name_zh" text NOT NULL,
	"name_vi" text DEFAULT '' NOT NULL,
	"name_en" text DEFAULT '' NOT NULL,
	CONSTRAINT "categories_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "cost_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"quote_id" integer,
	"status" "task_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" "customer_type" NOT NULL,
	"tax_code" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"contact" text DEFAULT '' NOT NULL,
	"default_incoterm" text DEFAULT '' NOT NULL,
	"default_incoterm_place" text DEFAULT '' NOT NULL,
	"payment_terms" text DEFAULT '' NOT NULL,
	"owner_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "deal_prices" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"quote_id" integer NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"currency" "currency" NOT NULL,
	"qty" numeric(18, 3) NOT NULL,
	"status" "deal_status" DEFAULT 'quoted' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exchange_rates" (
	"id" serial PRIMARY KEY NOT NULL,
	"currency" "currency" NOT NULL,
	"rate_to_vnd" numeric(18, 6) NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"effective_date" date NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_cost_profiles" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category_id" integer,
	"origin_country" text,
	"freight_pct" numeric(6, 3) DEFAULT '0' NOT NULL,
	"insurance_pct" numeric(6, 3) DEFAULT '0' NOT NULL,
	"duty_pct" numeric(6, 3) DEFAULT '0' NOT NULL,
	"import_vat_pct" numeric(6, 3) DEFAULT '0' NOT NULL,
	"import_vat_in_cost" boolean DEFAULT true NOT NULL,
	"clearance_pct" numeric(6, 3) DEFAULT '0' NOT NULL,
	"local_delivery_pct" numeric(6, 3) DEFAULT '0' NOT NULL,
	"other_pct" numeric(6, 3) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"category_id" integer,
	"customer_type" "customer_type" NOT NULL,
	"markup_pct" numeric(6, 2) NOT NULL,
	"min_margin_pct" numeric(6, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"sku" text NOT NULL,
	"category_id" integer,
	"brand_id" integer NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"name_zh" text NOT NULL,
	"name_vi" text DEFAULT '' NOT NULL,
	"name_en" text DEFAULT '' NOT NULL,
	"spec" text DEFAULT '' NOT NULL,
	"unit" text DEFAULT 'pcs' NOT NULL,
	"vat_rate" numeric(5, 2) DEFAULT '10' NOT NULL,
	"hs_code" text DEFAULT '' NOT NULL,
	"import_duty_pct" numeric(6, 3),
	"aliases" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_sku_unique" UNIQUE("sku")
);
--> statement-breakpoint
CREATE TABLE "purchase_prices" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"supplier_id" integer NOT NULL,
	"price" numeric(18, 4) NOT NULL,
	"currency" "currency" NOT NULL,
	"tax_included" boolean DEFAULT false NOT NULL,
	"incoterm" text DEFAULT 'EXW' NOT NULL,
	"moq" numeric(18, 3),
	"valid_from" date NOT NULL,
	"valid_to" date,
	"source_doc" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote_counters" (
	"day" text PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"quote_id" integer NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" integer,
	"brand_name" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	"qty" numeric(18, 3) DEFAULT '0' NOT NULL,
	"unit_price" numeric(18, 4),
	"vat_rate" numeric(5, 2) DEFAULT '0' NOT NULL,
	"purchase_price_id" integer,
	"unit_cost" numeric(18, 4),
	"cost_breakdown" jsonb,
	"cost_expired" boolean DEFAULT false NOT NULL,
	"no_cost" boolean DEFAULT false NOT NULL,
	"suggested_price" numeric(18, 4),
	"min_margin_pct" numeric(6, 2),
	"below_min" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" serial PRIMARY KEY NOT NULL,
	"quote_no" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"parent_quote_id" integer,
	"customer_id" integer NOT NULL,
	"sales_user_id" integer NOT NULL,
	"customer_type" "customer_type" NOT NULL,
	"currency" "currency" NOT NULL,
	"language" text NOT NULL,
	"incoterm" text DEFAULT '' NOT NULL,
	"incoterm_place" text DEFAULT '' NOT NULL,
	"payment_terms" text DEFAULT '' NOT NULL,
	"delivery_time" text DEFAULT '' NOT NULL,
	"valid_until" date NOT NULL,
	"status" "quote_status" DEFAULT 'draft' NOT NULL,
	"fx_snapshot" jsonb NOT NULL,
	"inquiry_text" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"submit_reason" text DEFAULT '' NOT NULL,
	"approved_by" integer,
	"approved_at" timestamp with time zone,
	"approval_note" text DEFAULT '' NOT NULL,
	"finalized_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"country" text DEFAULT 'VN' NOT NULL,
	"contact" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "role" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_tasks" ADD CONSTRAINT "cost_tasks_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_tasks" ADD CONSTRAINT "cost_tasks_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_prices" ADD CONSTRAINT "deal_prices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_prices" ADD CONSTRAINT "deal_prices_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_prices" ADD CONSTRAINT "deal_prices_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_cost_profiles" ADD CONSTRAINT "import_cost_profiles_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD CONSTRAINT "purchase_prices_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD CONSTRAINT "purchase_prices_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_prices" ADD CONSTRAINT "purchase_prices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_purchase_price_id_purchase_prices_id_fk" FOREIGN KEY ("purchase_price_id") REFERENCES "public"."purchase_prices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_sales_user_id_users_id_fk" FOREIGN KEY ("sales_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_prices_cust_prod_idx" ON "deal_prices" USING btree ("customer_id","product_id");--> statement-breakpoint
CREATE INDEX "exchange_rates_cur_idx" ON "exchange_rates" USING btree ("currency","effective_date");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_rules_cat_type_uq" ON "pricing_rules" USING btree ("category_id","customer_type") WHERE "pricing_rules"."category_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_rules_default_uq" ON "pricing_rules" USING btree ("customer_type") WHERE "pricing_rules"."category_id" is null;--> statement-breakpoint
CREATE INDEX "products_brand_idx" ON "products" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "purchase_prices_product_idx" ON "purchase_prices" USING btree ("product_id","valid_from");--> statement-breakpoint
CREATE INDEX "quote_lines_quote_idx" ON "quote_lines" USING btree ("quote_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_no_rev_uq" ON "quotes" USING btree ("quote_no","revision");--> statement-breakpoint
CREATE INDEX "quotes_sales_idx" ON "quotes" USING btree ("sales_user_id");