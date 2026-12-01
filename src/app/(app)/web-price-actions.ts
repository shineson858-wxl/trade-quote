"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { act } from "@/lib/action";
import { saveWebPrice, searchWebPrices, type Offer } from "@/lib/services/webPrice";

/** Button-triggered web lookup. Nothing is stored. */
export async function webSearchAction(productId: number) {
  const user = await requireUser();
  return act(async () => searchWebPrices(await getDb(), user, productId));
}

/** The user confirmed one offer: it becomes an "AI 网络参考价" purchase price with its source. */
export async function webConfirmAction(productId: number, offer: Offer, searchedAt: string) {
  const user = await requireUser();
  const r = await act(async () => saveWebPrice(await getDb(), user, { productId, offer, searchedAt }));
  revalidatePath("/prices");
  revalidatePath("/tasks");
  return r;
}
