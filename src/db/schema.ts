import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["sales", "buyer", "manager", "finance", "admin"]);
// export_cn = export to China (USD, VAT 0%, FCA Hữu Nghị by land or FOB Hải Phòng by sea, Chinese-English quote).
export const customerTypeEnum = pgEnum("customer_type", ["domestic", "export", "epe", "export_cn"]);
export const currencyEnum = pgEnum("currency", ["VND", "USD", "CNY"]);
export const quoteStatusEnum = pgEnum("quote_status", [
  "draft",
  "pending_approval",
  "rejected",
  "approved",
  "finalized",
  "won",
  "lost",
]);
export const dealStatusEnum = pgEnum("deal_status", ["quoted", "won"]);
export const taskStatusEnum = pgEnum("task_status", ["open", "done"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  nameZh: text("name_zh").notNull(),
  nameVi: text("name_vi").notNull().default(""),
  nameEn: text("name_en").notNull().default(""),
});

export const brands = pgTable("brands", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  // ISO country code of the brand's usual origin, e.g. CN, JP, DE, VN.
  country: text("country").notNull().default(""),
});

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    sku: text("sku").notNull().unique(),
    categoryId: integer("category_id").references(() => categories.id),
    // Every product must carry its actual brand.
    brandId: integer("brand_id")
      .notNull()
      .references(() => brands.id),
    model: text("model").notNull().default(""),
    nameZh: text("name_zh").notNull(),
    nameVi: text("name_vi").notNull().default(""),
    nameEn: text("name_en").notNull().default(""),
    spec: text("spec").notNull().default(""),
    unit: text("unit").notNull().default("pcs"),
    // Output VAT rate on domestic sale, percent (8 or 10 in Vietnam).
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }).notNull().default("10"),
    hsCode: text("hs_code").notNull().default(""),
    // Product-specific import duty %, overrides the import cost profile when set.
    importDutyPct: numeric("import_duty_pct", { precision: 6, scale: 3 }),
    // Alternative names customers use, separated by "|" (used for matching inquiries).
    aliases: text("aliases").notNull().default(""),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("products_brand_idx").on(t.brandId)],
);

export const suppliers = pgTable("suppliers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  // ISO country code. Anything other than VN is treated as an import.
  country: text("country").notNull().default("VN"),
  contact: text("contact").notNull().default(""),
  createdAt: createdAt(),
});

export const purchasePrices = pgTable(
  "purchase_prices",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    supplierId: integer("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    price: numeric("price", { precision: 18, scale: 4 }).notNull(),
    currency: currencyEnum("currency").notNull(),
    taxIncluded: boolean("tax_included").notNull().default(false),
    // Purchase incoterm: EXW / FOB / CIF / DAP / DDP ... CIF and later skip freight/insurance.
    incoterm: text("incoterm").notNull().default("EXW"),
    moq: numeric("moq", { precision: 18, scale: 3 }),
    // Quantity breaks: [{ minQty: "100", price: "40000" }, ...] in the same currency; the base price applies below the first break.
    tierPrices: jsonb("tier_prices").$type<{ minQty: string; price: string }[]>(),
    // Supply lead time in days from order to our warehouse.
    leadTimeDays: integer("lead_time_days"),
    // False when the source did not say whether the price includes VAT (VipoMall, web).
    taxKnown: boolean("tax_known").notNull().default(true),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
    sourceDoc: text("source_doc").notNull().default(""),
    // manual | excel | ai_doc (AI-read supplier quotation) | web (AI web reference price)
    sourceType: text("source_type").notNull().default("manual"),
    // For web reference prices: the page the price was read from, and when.
    sourceUrl: text("source_url").notNull().default(""),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
    note: text("note").notNull().default(""),
    createdBy: integer("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("purchase_prices_product_idx").on(t.productId, t.validFrom)],
);

// Default markup and minimum margin by product category and customer type.
// categoryId NULL = the fallback rule for that customer type.
export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: serial("id").primaryKey(),
    categoryId: integer("category_id").references(() => categories.id),
    customerType: customerTypeEnum("customer_type").notNull(),
    markupPct: numeric("markup_pct", { precision: 6, scale: 2 }).notNull(),
    minMarginPct: numeric("min_margin_pct", { precision: 6, scale: 2 }).notNull(),
  },
  (t) => [
    uniqueIndex("pricing_rules_cat_type_uq")
      .on(t.categoryId, t.customerType)
      .where(sql`${t.categoryId} is not null`),
    uniqueIndex("pricing_rules_default_uq")
      .on(t.customerType)
      .where(sql`${t.categoryId} is null`),
  ],
);

// Import cost profile: applied when the supplier is outside Vietnam.
// Matching order: category+origin, category, origin, default (both NULL).
export const importCostProfiles = pgTable("import_cost_profiles", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  categoryId: integer("category_id").references(() => categories.id),
  originCountry: text("origin_country"),
  // Percent of the purchase (goods) value.
  freightPct: numeric("freight_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  // Percent of (goods + freight).
  insurancePct: numeric("insurance_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  // Percent of CIF value; product.importDutyPct overrides.
  dutyPct: numeric("duty_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  // Import VAT, percent of (CIF + duty).
  importVatPct: numeric("import_vat_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  // Whether import VAT is counted into cost (if not reclaimable it must be).
  importVatInCost: boolean("import_vat_in_cost").notNull().default(true),
  // Customs clearance, brokerage, Form E/CO, inspection — percent of CIF.
  clearancePct: numeric("clearance_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  // Port to warehouse/customer delivery, percent of CIF.
  localDeliveryPct: numeric("local_delivery_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  // Other import costs (bank fees, storage), percent of CIF.
  otherPct: numeric("other_pct", { precision: 6, scale: 3 }).notNull().default("0"),
  // Where the figures come from (customs tariff page, logistics quote ...). AI-found profiles start as "draft"
  // and are used for costing only after a manager verifies them.
  sourceUrl: text("source_url").notNull().default(""),
  sourceNote: text("source_note").notNull().default(""),
  status: text("status").notNull().default("verified"),
  verifiedBy: integer("verified_by").references(() => users.id),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
});

export const exchangeRates = pgTable(
  "exchange_rates",
  {
    id: serial("id").primaryKey(),
    // 1 unit of `currency` = `rateToVnd` VND.
    currency: currencyEnum("currency").notNull(),
    rateToVnd: numeric("rate_to_vnd", { precision: 18, scale: 6 }).notNull(),
    source: text("source").notNull().default(""),
    effectiveDate: date("effective_date").notNull(),
    createdBy: integer("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("exchange_rates_cur_idx").on(t.currency, t.effectiveDate)],
);

export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  type: customerTypeEnum("type").notNull(),
  taxCode: text("tax_code").notNull().default(""),
  address: text("address").notNull().default(""),
  contact: text("contact").notNull().default(""),
  defaultIncoterm: text("default_incoterm").notNull().default(""),
  defaultIncotermPlace: text("default_incoterm_place").notNull().default(""),
  paymentTerms: text("payment_terms").notNull().default(""),
  ownerUserId: integer("owner_user_id").references(() => users.id),
  createdAt: createdAt(),
});

export const quotes = pgTable("quotes", {
  id: serial("id").primaryKey(),
  quoteNo: text("quote_no").notNull(),
  revision: integer("revision").notNull().default(0),
  // Previous revision this one supersedes.
  parentQuoteId: integer("parent_quote_id"),
  customerId: integer("customer_id")
    .notNull()
    .references(() => customers.id),
  salesUserId: integer("sales_user_id")
    .notNull()
    .references(() => users.id),
  customerType: customerTypeEnum("customer_type").notNull(),
  currency: currencyEnum("currency").notNull(),
  // "vi-zh" for domestic bilingual, "en" for export.
  language: text("language").notNull(),
  incoterm: text("incoterm").notNull().default(""),
  incotermPlace: text("incoterm_place").notNull().default(""),
  paymentTerms: text("payment_terms").notNull().default(""),
  deliveryTime: text("delivery_time").notNull().default(""),
  // Delivery date the customer asked for; lines whose supply lead time cannot meet it are flagged.
  requiredDate: date("required_date"),
  validUntil: date("valid_until").notNull(),
  status: quoteStatusEnum("status").notNull().default("draft"),
  // Exchange rates locked when the quote was priced: { USD: "25400", CNY: "3500", date, source }.
  fxSnapshot: jsonb("fx_snapshot").$type<FxSnapshot>().notNull(),
  inquiryText: text("inquiry_text").notNull().default(""),
  // Internal only (never printed): open questions from the AI pre-fill, delivery place, etc.
  internalNotes: text("internal_notes").notNull().default(""),
  notes: text("notes").notNull().default(""),
  submitReason: text("submit_reason").notNull().default(""),
  approvedBy: integer("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvalNote: text("approval_note").notNull().default(""),
  finalizedAt: timestamp("finalized_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("quotes_no_rev_uq").on(t.quoteNo, t.revision), index("quotes_sales_idx").on(t.salesUserId)]);

export type FxSnapshot = {
  date: string;
  source: string;
  // VND per 1 unit of currency.
  rates: Partial<Record<"VND" | "USD" | "CNY", string>>;
};

export const quoteLines = pgTable(
  "quote_lines",
  {
    id: serial("id").primaryKey(),
    quoteId: integer("quote_id")
      .notNull()
      .references(() => quotes.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    productId: integer("product_id").references(() => products.id),
    brandName: text("brand_name").notNull().default(""),
    // Product name only (bilingual for domestic quotes); model and specification live in `spec`.
    description: text("description").notNull().default(""),
    spec: text("spec").notNull().default(""),
    unit: text("unit").notNull().default(""),
    qty: numeric("qty", { precision: 18, scale: 3 }).notNull().default("0"),
    unitPrice: numeric("unit_price", { precision: 18, scale: 4 }),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }).notNull().default("0"),
    // --- Cost snapshot (never shown to sales) ---
    purchasePriceId: integer("purchase_price_id").references(() => purchasePrices.id),
    unitCost: numeric("unit_cost", { precision: 18, scale: 4 }),
    costBreakdown: jsonb("cost_breakdown").$type<Record<string, string>>(),
    costExpired: boolean("cost_expired").notNull().default(false),
    // Cost taken from an AI web reference price rather than a supplier document.
    costFromWeb: boolean("cost_from_web").notNull().default(false),
    // Snapshot of the price used: its source type, VAT status, and lead time (for the manager and the late-delivery check).
    costSourceType: text("cost_source_type"),
    costTaxKnown: boolean("cost_tax_known").notNull().default(true),
    costTaxIncluded: boolean("cost_tax_included"),
    leadTimeDays: integer("lead_time_days"),
    noCost: boolean("no_cost").notNull().default(false),
    suggestedPrice: numeric("suggested_price", { precision: 18, scale: 4 }),
    minMarginPct: numeric("min_margin_pct", { precision: 6, scale: 2 }),
    belowMin: boolean("below_min").notNull().default(false),
  },
  (t) => [index("quote_lines_quote_idx").on(t.quoteId)],
);

// Final selling prices per customer and product, written when a quote is finalized.
export const dealPrices = pgTable(
  "deal_prices",
  {
    id: serial("id").primaryKey(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    quoteId: integer("quote_id")
      .notNull()
      .references(() => quotes.id),
    unitPrice: numeric("unit_price", { precision: 18, scale: 4 }).notNull(),
    currency: currencyEnum("currency").notNull(),
    qty: numeric("qty", { precision: 18, scale: 3 }).notNull(),
    status: dealStatusEnum("status").notNull().default("quoted"),
    createdAt: createdAt(),
  },
  (t) => [index("deal_prices_cust_prod_idx").on(t.customerId, t.productId)],
);

// Product quoted without any purchase price: buyer must add one.
export const costTasks = pgTable("cost_tasks", {
  id: serial("id").primaryKey(),
  productId: integer("product_id")
    .notNull()
    .references(() => products.id),
  quoteId: integer("quote_id").references(() => quotes.id),
  status: taskStatusEnum("status").notNull().default("open"),
  createdAt: createdAt(),
});

export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: integer("entity_id"),
  detail: jsonb("detail"),
  createdAt: createdAt(),
});

export const quoteCounters = pgTable("quote_counters", {
  day: text("day").primaryKey(),
  seq: integer("seq").notNull().default(0),
});

// Rows from a price import that could not be stored yet (e.g. missing brand). Buyers fix them in the system
// ("待补品牌" list) and import them one by one; nothing is lost from the original sheet.
export const importPending = pgTable(
  "import_pending",
  {
    id: serial("id").primaryKey(),
    batch: text("batch").notNull(),
    rowNo: integer("row_no").notNull(),
    values: jsonb("values").$type<Record<string, string>>().notNull(),
    errors: jsonb("errors").$type<string[]>().notNull(),
    // open | resolved | dropped
    status: text("status").notNull().default("open"),
    createdBy: integer("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("import_pending_status_idx").on(t.status, t.batch)],
);
