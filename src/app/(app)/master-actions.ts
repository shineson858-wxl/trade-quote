"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { act, type ActionResult } from "@/lib/action";
import * as m from "@/lib/services/master";

type FormAction = (prev: unknown, form: FormData) => Promise<ActionResult>;

function formAction(fn: (db: Awaited<ReturnType<typeof getDb>>, actor: Awaited<ReturnType<typeof requireUser>>, f: Record<string, unknown>) => Promise<unknown>, path: string): FormAction {
  return async (_prev, form) => {
    const user = await requireUser();
    const r = await act(async () => fn(await getDb(), user, Object.fromEntries(form.entries())));
    if (r.ok) revalidatePath(path);
    return r;
  };
}

export const saveProductAction = async (p: unknown, f: FormData) => formAction(m.saveProduct, "/products")(p, f);
export const savePriceAction = async (p: unknown, f: FormData) => formAction(m.savePurchasePrice, "/prices")(p, f);
export const saveCustomerAction = async (p: unknown, f: FormData) => formAction(m.saveCustomer, "/customers")(p, f);
export const saveRuleAction = async (p: unknown, f: FormData) => formAction(m.saveRule, "/settings/rules")(p, f);
export const saveProfileAction = async (p: unknown, f: FormData) => formAction(m.saveImportProfile, "/settings/rules")(p, f);
export const addFxAction = async (p: unknown, f: FormData) => formAction(m.addFxRate, "/settings/fx")(p, f);
export const saveUserAction = async (p: unknown, f: FormData) => formAction(m.saveUser, "/settings/users")(p, f);
export const deleteRuleAction = async (p: unknown, f: FormData) =>
  formAction((db, u, x) => m.deleteRule(db, u, Number(x.id)), "/settings/rules")(p, f);
export const deleteProfileAction = async (p: unknown, f: FormData) =>
  formAction((db, u, x) => m.deleteImportProfile(db, u, Number(x.id)), "/settings/rules")(p, f);
export const closeTaskAction = async (p: unknown, f: FormData) =>
  formAction((db, u, x) => m.closeTask(db, u, Number(x.id)), "/tasks")(p, f);

export const aiImportCostsAction = async (p: unknown, f: FormData) =>
  formAction(async (db, u, x) => {
    const { lookupImportCosts } = await import("@/lib/services/importCostAi");
    return lookupImportCosts(db, u, {
      categoryId: x.categoryId ? Number(x.categoryId) : null,
      originCountry: String(x.originCountry ?? "CN"),
      hsCode: String(x.hsCode ?? ""),
      description: String(x.description ?? ""),
    });
  }, "/settings/rules")(p, f);

export const verifyProfileAction = async (p: unknown, f: FormData) =>
  formAction(async (db, u, x) => {
    const { verifyImportProfile } = await import("@/lib/services/importCostAi");
    return verifyImportProfile(db, u, Number(x.id));
  }, "/settings/rules")(p, f);

export const fixPendingAction = async (p: unknown, f: FormData) =>
  formAction(async (db, u, x) => {
    const { fixPending } = await import("@/lib/services/importPending");
    const { id, ...rest } = x;
    return fixPending(db, u, Number(id), Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])));
  }, "/prices/pending")(p, f);

export const dropPendingAction = async (p: unknown, f: FormData) =>
  formAction(async (db, u, x) => {
    const { dropPending } = await import("@/lib/services/importPending");
    return dropPending(db, u, Number(x.id));
  }, "/prices/pending")(p, f);
