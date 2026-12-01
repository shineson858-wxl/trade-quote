export type Role = "sales" | "buyer" | "manager" | "finance" | "admin";

export const ROLES: Role[] = ["sales", "buyer", "manager", "finance", "admin"];

/** Cost, landed-cost breakdown and exact margin %. Sales and buyers never get these from the server on quote screens. */
export const canSeeCost = (r: Role) => r === "manager" || r === "finance" || r === "admin";
/** Selling prices, customers and quotes. Buyers cannot see them. */
export const canSeeSales = (r: Role) => r !== "buyer";
/** Purchase price table. Sales cannot see it. */
export const canSeePurchasePrices = (r: Role) => r !== "sales";
export const canEditPurchasePrices = (r: Role) => r === "buyer" || r === "manager" || r === "admin";
export const canEditPricingRules = (r: Role) => r === "manager" || r === "admin";
export const canEditFx = (r: Role) => r === "finance" || r === "manager" || r === "admin";
export const canEditMasterData = (r: Role) => r === "manager" || r === "admin";
export const canQuote = (r: Role) => r === "sales" || r === "manager";
export const canApprove = (r: Role) => r === "manager";
export const canSeeAllQuotes = (r: Role) => r === "manager" || r === "finance" || r === "admin";
export const canManageUsers = (r: Role) => r === "admin" || r === "manager";
