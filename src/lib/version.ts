/** Build identity, injected at build time by next.config.ts. */
export const APP_VERSION = process.env.APP_VERSION ?? "dev";
export const APP_COMMIT = process.env.APP_COMMIT ?? "";
export const APP_BUILT = process.env.APP_BUILT ?? "";
export const versionLabel = () => `v${APP_VERSION}${APP_COMMIT ? ` (${APP_COMMIT})` : ""}`;
