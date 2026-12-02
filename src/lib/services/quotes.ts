import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import Decimal from "decimal.js";
import type { DB } from "@/db";
import {
  auditLog,
  costTasks,
  customers,
  dealPrices,
  quoteCounters,
  quoteLines,
  quotes,
  users,
} from "@/db/schema";
import { AppError, conflict, forbidden, notFound } from "@/lib/errors";
import { canApprove, canQuote, canSeeAllQuotes, canSeeCost, canSeeSales, type Role } from "@/lib/perm";
import { isBelowMin, isDomestic, marginPct, quoteTotals, type Currency, type CustomerType } from "@/lib/pricing";
import { costProduct, fxSnapshot, today } from "./costing";
import { DEFAULT_PAYMENT_TERMS } from "@/lib/quoteDoc";

export type Actor = { id: number; role: Role; name: string };

export const EDITABLE = ["draft", "rejected"] as const;
/** Company practice (existing quotations): valid 3 days. Override with QUOTE_VALID_DAYS. */
export const DEFAULT_VALID_DAYS = Number(process.env.QUOTE_VALID_DAYS) || 3;
/** Export incoterms that always need manager approval. */
export const APPROVAL_INCOTERMS = new Set(["DDP"]);

/** Default trade terms per customer type (customer record can override). China: FCA Hữu Nghị by land; FOB Hải Phòng by sea. */
export const DEFAULT_INCOTERM: Record<CustomerType, { term: string; place: string }> = {
  domestic: { term: "", place: "" },
  export: { term: "FOB", place: "Hai Phong Port" },
  epe: { term: "DAP", place: "" },
  export_cn: { term: "FCA", place: "Hữu Nghị border gate (友谊关), Lạng Sơn" },
};

export function currencyFor(type: CustomerType): Currency {
  return isDomestic(type) ? "VND" : "USD";
}
export function languageFor(type: CustomerType) {
  if (type === "domestic") return "vi-zh";
  if (type === "export_cn") return "zh-en";
  return "en";
}
function addDays(d: string, n: number) {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

async function nextQuoteNo(db: DB) {
  // Company numbering, as on existing quotations: BG-2026.09.23-001
  const day = today().replace(/-/g, ".");
  const [row] = await db
    .insert(quoteCounters)
    .values({ day, seq: 1 })
    .onConflictDoUpdate({ target: quoteCounters.day, set: { seq: sql`${quoteCounters.seq} + 1` } })
    .returning({ seq: quoteCounters.seq });
  return `BG-${day}-${String(row.seq).padStart(3, "0")}`;
}

async function audit(db: DB, actor: Actor, action: string, entityId: number, detail?: unknown) {
  await db.insert(auditLog).values({ userId: actor.id, action, entity: "quote", entityId, detail: detail ?? null });
}

async function loadQuoteForActor(db: DB, actor: Actor, id: number) {
  if (!canSeeSales(actor.role)) throw forbidden();
  const [q] = await db.select().from(quotes).where(eq(quotes.id, id));
  if (!q) throw notFound();
  if (!canSeeAllQuotes(actor.role) && q.salesUserId !== actor.id) throw notFound();
  return q;
}

export async function createQuote(db: DB, actor: Actor, input: { customerId: number; inquiryText?: string }) {
  if (!canQuote(actor.role)) throw forbidden();
  const [c] = await db.select().from(customers).where(eq(customers.id, input.customerId));
  if (!c) throw notFound();
  const fx = await fxSnapshot(db);
  const quoteNo = await nextQuoteNo(db);
  const [q] = await db
    .insert(quotes)
    .values({
      quoteNo,
      customerId: c.id,
      salesUserId: actor.id,
      customerType: c.type,
      currency: currencyFor(c.type),
      language: languageFor(c.type),
      incoterm: isDomestic(c.type) ? "" : c.defaultIncoterm || DEFAULT_INCOTERM[c.type].term,
      incotermPlace: isDomestic(c.type) ? "" : c.defaultIncotermPlace || DEFAULT_INCOTERM[c.type].place,
      paymentTerms: c.paymentTerms || DEFAULT_PAYMENT_TERMS,
      validUntil: addDays(today(), DEFAULT_VALID_DAYS),
      fxSnapshot: fx,
      inquiryText: input.inquiryText ?? "",
    })
    .returning();
  await audit(db, actor, "create", q.id);
  return q;
}

export type LineInput = {
  productId?: number | null;
  description: string;
  spec?: string | null;
  unit: string;
  qty: string;
  unitPrice?: string | null;
  vatRate?: string | null;
};

/** Replace all lines of an editable quote. Costs are always recomputed on the server from the price database. */
export async function saveLines(
  db: DB,
  actor: Actor,
  quoteId: number,
  lines: LineInput[],
  header?: Partial<{ incoterm: string; incotermPlace: string; paymentTerms: string; deliveryTime: string; notes: string; validUntil: string; requiredDate: string | null }>,
) {
  const q = await loadQuoteForActor(db, actor, quoteId);
  if (!canQuote(actor.role) || (q.salesUserId !== actor.id && actor.role !== "manager")) throw forbidden();
  if (!(EDITABLE as readonly string[]).includes(q.status)) throw conflict("当前状态不可修改 / Không thể sửa ở trạng thái này");

  const rows: (typeof quoteLines.$inferInsert)[] = [];
  let i = 1;
  for (const l of lines) {
    const base = {
      quoteId,
      lineNo: i++,
      productId: l.productId ?? null,
      description: l.description.trim(),
      spec: (l.spec ?? "").trim(),
      unit: l.unit.trim(),
      qty: normNum(l.qty) ?? "0",
      // Only a VND price may be typed with dots as thousands separators (45.000 = 45000).
      unitPrice: normNum(l.unitPrice, q.currency === "VND"),
      vatRate: isDomestic(q.customerType) ? (normNum(l.vatRate) ?? "10") : "0",
    };
    if (l.productId) {
      const c = await costProduct(db, {
        productId: l.productId,
        customerId: q.customerId,
        customerType: q.customerType,
        currency: q.currency,
        language: q.language,
        fx: q.fxSnapshot.rates,
        qty: base.qty,
      });
      rows.push({
        ...base,
        brandName: c.brandName,
        purchasePriceId: c.purchasePriceId,
        unitCost: c.unitCost,
        costBreakdown: c.breakdown,
        costExpired: c.costExpired,
        costFromWeb: c.costFromWeb,
        costSourceType: c.costSourceType,
        costTaxKnown: c.costTaxKnown,
        costTaxIncluded: c.costTaxIncluded,
        leadTimeDays: c.leadTimeDays,
        noCost: c.noCost,
        suggestedPrice: c.suggestedPrice,
        minMarginPct: c.minMarginPct,
        belowMin: isBelowMin(base.unitPrice, c.unitCost, c.minMarginPct),
      });
    } else {
      rows.push({ ...base, brandName: "", noCost: true });
    }
  }

  await db.transaction(async (tx) => {
    // Optimistic lock: only proceed if the quote is still editable.
    const upd = await tx
      .update(quotes)
      .set({ updatedAt: new Date(), ...(header ?? {}), ...(header && "requiredDate" in header ? { requiredDate: header.requiredDate || null } : {}) })
      .where(and(eq(quotes.id, quoteId), inArray(quotes.status, [...EDITABLE])))
      .returning({ id: quotes.id });
    if (upd.length === 0) throw conflict();
    await tx.delete(quoteLines).where(eq(quoteLines.quoteId, quoteId));
    if (rows.length) await tx.insert(quoteLines).values(rows);
  });
  return getQuote(db, actor, quoteId);
}

export function normNum(v: string | null | undefined, dotThousands = false): string | null {
  if (v == null) return null;
  const s = String(v).trim().replace(/\s/g, "");
  if (s === "") return null;
  // Quantities and USD prices: "." is the decimal point, "," a thousands separator.
  // VND prices: also accept 1.234.567 as typed in Vietnam.
  let n = s;
  if (dotThousands && /^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, "");
  else n = n.replace(/,/g, "");
  try {
    const d = new Decimal(n);
    return d.isFinite() ? d.toString() : null;
  } catch {
    return null;
  }
}

/**
 * "重新报价": lock today's exchange rates and re-read the price database (latest purchase price, brand, import costs).
 * With resetPrices, every product line goes back to the suggested price.
 */
export async function repriceQuote(db: DB, actor: Actor, quoteId: number, resetPrices = false) {
  const q = await loadQuoteForActor(db, actor, quoteId);
  if (!(EDITABLE as readonly string[]).includes(q.status)) throw conflict("当前状态不可修改 / Không thể sửa ở trạng thái này");
  const fx = await fxSnapshot(db);
  await db.update(quotes).set({ fxSnapshot: fx }).where(eq(quotes.id, quoteId));
  const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.lineNo));
  const input: LineInput[] = [];
  for (const l of lines) {
    let unitPrice = l.unitPrice;
    let description = l.description;
    let spec = l.spec;
    if (l.productId) {
      const c = await costProduct(db, {
        productId: l.productId,
        customerId: q.customerId,
        customerType: q.customerType,
        currency: q.currency,
        language: q.language,
        fx: fx.rates,
        qty: l.qty,
      });
      description = c.description;
      spec = c.spec;
      if (resetPrices || !unitPrice) unitPrice = c.suggestedPrice;
    }
    input.push({ productId: l.productId, description, spec, unit: l.unit, qty: l.qty, unitPrice, vatRate: l.vatRate });
  }
  await audit(db, actor, "reprice", quoteId, { resetPrices, fx });
  return saveLines(db, actor, quoteId, input);
}

export function validateQuote(
  q: { customerType: CustomerType; incoterm: string; incotermPlace: string; paymentTerms: string },
  lines: { lineNo: number; description: string; unit: string; qty: string; unitPrice: string | null; productId?: number | null; brandName?: string }[],
): string[] {
  const errs: string[] = [];
  if (lines.length === 0) errs.push("报价单没有商品行 / Báo giá chưa có dòng hàng");
  for (const l of lines) {
    const tag = `第 ${l.lineNo} 行 / Dòng ${l.lineNo}`;
    if (!l.description) errs.push(`${tag}：缺少描述 / thiếu mô tả`);
    // Every product must carry its actual brand: a line must be linked to a product in the price database.
    if (!l.productId || !l.brandName) errs.push(`${tag}：未选择商品档案，缺少实际品牌 / chưa chọn hàng, thiếu thương hiệu`);
    if (!l.unit) errs.push(`${tag}：缺少单位 / thiếu đơn vị`);
    if (!(Number(l.qty) > 0)) errs.push(`${tag}：数量必须大于 0 / số lượng phải > 0`);
    if (l.unitPrice == null || !(Number(l.unitPrice) > 0)) errs.push(`${tag}：单价为空或为 0 / đơn giá trống hoặc bằng 0`);
  }
  if (!q.paymentTerms.trim()) errs.push("缺少付款条件 / Thiếu điều kiện thanh toán");
  if (!isDomestic(q.customerType)) {
    if (!q.incoterm.trim()) errs.push("外贸报价缺少贸易术语 / Missing incoterm");
    if (!q.incotermPlace.trim()) errs.push("贸易术语缺少地点 / Incoterm place is required");
  }
  return errs;
}

/** Sales submits. All lines on/above minimum margin → finalized; otherwise → manager approval. */
export async function submitQuote(db: DB, actor: Actor, quoteId: number, reason = "") {
  const q = await loadQuoteForActor(db, actor, quoteId);
  if (q.salesUserId !== actor.id && actor.role !== "manager") throw forbidden();
  const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.lineNo));
  const errs = validateQuote(q, lines);
  if (errs.length) throw new AppError("invalid", "报价单未通过校验 / Báo giá chưa hợp lệ", errs);
  const needsApproval = lines.some((l) => l.belowMin) || APPROVAL_INCOTERMS.has(q.incoterm.toUpperCase());
  if (needsApproval && !reason.trim()) {
    throw new AppError("reason_required", "低于最低毛利或 DDP，提交审批需填写原因 / Cần ghi lý do khi gửi duyệt");
  }
  const next = needsApproval ? "pending_approval" : "finalized";
  await db.transaction(async (tx) => {
    const upd = await tx
      .update(quotes)
      .set({
        status: next,
        submitReason: reason,
        updatedAt: new Date(),
        ...(next === "finalized" ? { finalizedAt: new Date() } : {}),
      })
      .where(and(eq(quotes.id, quoteId), inArray(quotes.status, [...EDITABLE])))
      .returning({ id: quotes.id });
    if (upd.length === 0) throw conflict();
    if (next === "finalized") await recordDeals(tx as unknown as DB, quoteId);
    await audit(tx as unknown as DB, actor, next === "finalized" ? "finalize" : "submit", quoteId, { reason });
  });
  return next;
}

export async function decideQuote(db: DB, actor: Actor, quoteId: number, approve: boolean, note = "") {
  if (!canApprove(actor.role)) throw forbidden();
  await db.transaction(async (tx) => {
    const upd = await tx
      .update(quotes)
      .set(
        approve
          ? { status: "finalized", approvedBy: actor.id, approvedAt: new Date(), approvalNote: note, finalizedAt: new Date(), updatedAt: new Date() }
          : { status: "rejected", approvedBy: actor.id, approvedAt: new Date(), approvalNote: note, updatedAt: new Date() },
      )
      .where(and(eq(quotes.id, quoteId), eq(quotes.status, "pending_approval")))
      .returning({ id: quotes.id });
    if (upd.length === 0) throw conflict();
    if (approve) await recordDeals(tx as unknown as DB, quoteId);
    await audit(tx as unknown as DB, actor, approve ? "approve" : "reject", quoteId, { note });
  });
}

async function recordDeals(db: DB, quoteId: number) {
  const [q] = await db.select().from(quotes).where(eq(quotes.id, quoteId));
  const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId));
  const rows = lines
    .filter((l) => l.productId && l.unitPrice)
    .map((l) => ({ customerId: q.customerId, productId: l.productId!, quoteId, unitPrice: l.unitPrice!, currency: q.currency, qty: l.qty }));
  if (rows.length) await db.insert(dealPrices).values(rows);
  const missing = lines.filter((l) => l.productId && l.noCost);
  if (missing.length) await db.insert(costTasks).values(missing.map((l) => ({ productId: l.productId!, quoteId })));
}

export async function markOutcome(db: DB, actor: Actor, quoteId: number, won: boolean) {
  const q = await loadQuoteForActor(db, actor, quoteId);
  if (q.salesUserId !== actor.id && actor.role !== "manager") throw forbidden();
  await db.transaction(async (tx) => {
    const upd = await tx
      .update(quotes)
      .set({ status: won ? "won" : "lost", updatedAt: new Date() })
      .where(and(eq(quotes.id, quoteId), eq(quotes.status, "finalized")))
      .returning({ id: quotes.id });
    if (upd.length === 0) throw conflict();
    if (won) await tx.update(dealPrices).set({ status: "won" }).where(eq(dealPrices.quoteId, quoteId));
    else await tx.delete(dealPrices).where(eq(dealPrices.quoteId, quoteId));
    await audit(tx as unknown as DB, actor, won ? "won" : "lost", quoteId);
  });
}

/** New revision of a sent/rejected quote: same number, revision + 1, back to draft. */
export async function reviseQuote(db: DB, actor: Actor, quoteId: number) {
  const q = await loadQuoteForActor(db, actor, quoteId);
  if (!canQuote(actor.role) || (q.salesUserId !== actor.id && actor.role !== "manager")) throw forbidden();
  if (q.status === "draft" || q.status === "pending_approval") throw conflict("草稿或审批中的报价不需要修订 / Không cần tạo phiên bản mới");
  const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.lineNo));
  const [maxRev] = await db
    .select({ r: sql<number>`max(${quotes.revision})` })
    .from(quotes)
    .where(eq(quotes.quoteNo, q.quoteNo));
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = q;
  const [nq] = await db
    .insert(quotes)
    .values({
      ...rest,
      revision: Number(maxRev.r) + 1,
      parentQuoteId: q.id,
      status: "draft",
      submitReason: "",
      approvedBy: null,
      approvedAt: null,
      approvalNote: "",
      finalizedAt: null,
      validUntil: addDays(today(), DEFAULT_VALID_DAYS),
    })
    .returning();
  if (lines.length) {
    await db.insert(quoteLines).values(lines.map(({ id: _i, quoteId: _q, ...l }) => ({ ...l, quoteId: nq.id })));
  }
  await audit(db, actor, "revise", nq.id, { from: q.id });
  return nq;
}

/** Quote as the actor is allowed to see it. Cost fields are stripped for sales on the server. */
export async function getQuote(db: DB, actor: Actor, quoteId: number) {
  const q = await loadQuoteForActor(db, actor, quoteId);
  const [cust] = await db.select().from(customers).where(eq(customers.id, q.customerId));
  const [sales] = await db.select({ name: users.name }).from(users).where(eq(users.id, q.salesUserId));
  const lines = await db.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.lineNo));
  const showCost = canSeeCost(actor.role);
  const totals = quoteTotals(lines, q.currency, isDomestic(q.customerType));
  return {
    quote: q,
    customer: cust,
    salesName: sales?.name ?? "",
    totals,
    canSeeCost: showCost,
    lines: lines.map((l) => {
      const pub = {
        id: l.id,
        lineNo: l.lineNo,
        productId: l.productId,
        brandName: l.brandName,
        description: l.description,
        spec: l.spec,
        unit: l.unit,
        qty: trimNum(l.qty)!,
        unitPrice: trimNum(l.unitPrice),
        vatRate: trimNum(l.vatRate)!,
        suggestedPrice: trimNum(l.suggestedPrice),
        costExpired: l.costExpired,
        costFromWeb: l.costFromWeb,
        noCost: l.noCost,
        leadTimeDays: l.leadTimeDays,
        // Supply lead time cannot meet the date the customer asked for.
        lateRisk: lateRisk(q.requiredDate, l.leadTimeDays),
        // Green/red only — no number.
        marginOk: l.noCost || !l.unitPrice ? null : !l.belowMin,
      };
      if (!showCost) return { ...pub, unitCost: undefined, marginPct: undefined, minMarginPct: undefined, costBreakdown: undefined };
      return {
        ...pub,
        unitCost: trimNum(l.unitCost),
        marginPct: marginPct(l.unitPrice, l.unitCost),
        minMarginPct: l.minMarginPct,
        costBreakdown: l.costBreakdown,
        costSourceType: l.costSourceType,
        costTaxKnown: l.costTaxKnown,
        costTaxIncluded: l.costTaxIncluded,
      };
    }),
  };
}

export async function listQuotes(db: DB, actor: Actor, opts: { status?: string } = {}) {
  if (!canSeeSales(actor.role)) throw forbidden();
  const conds = [];
  if (!canSeeAllQuotes(actor.role)) conds.push(eq(quotes.salesUserId, actor.id));
  if (opts.status) conds.push(eq(quotes.status, opts.status as (typeof quotes.status.enumValues)[number]));
  return db
    .select({
      id: quotes.id,
      quoteNo: quotes.quoteNo,
      revision: quotes.revision,
      status: quotes.status,
      currency: quotes.currency,
      customerName: customers.name,
      customerType: quotes.customerType,
      salesName: users.name,
      validUntil: quotes.validUntil,
      createdAt: quotes.createdAt,
      belowMin: sql<boolean>`exists(select 1 from quote_lines ql where ql.quote_id = ${quotes.id} and ql.below_min)`,
      total: sql<string>`coalesce((select sum(ql.qty * coalesce(ql.unit_price,0)) from quote_lines ql where ql.quote_id = ${quotes.id}),0)`,
    })
    .from(quotes)
    .innerJoin(customers, eq(customers.id, quotes.customerId))
    .innerJoin(users, eq(users.id, quotes.salesUserId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(quotes.createdAt), desc(quotes.id))
    .limit(200);
}

/** "200.000" -> "200", "45000.0000" -> "45000": numeric columns come back padded from PostgreSQL. */
function trimNum(v: string | null): string | null {
  return v == null ? null : new Decimal(v).toString();
}

/** True when today + lead time is after the customer's required date. */
export function lateRisk(requiredDate: string | null, leadTimeDays: number | null, todayStr = today()) {
  if (!requiredDate || leadTimeDays == null) return false;
  const d = new Date(todayStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + leadTimeDays);
  return d.toISOString().slice(0, 10) > requiredDate;
}
