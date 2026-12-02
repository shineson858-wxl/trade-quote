import fs from "node:fs";
import path from "node:path";
import { currentUser } from "@/lib/auth";

/**
 * Company logo, seal and signature for printed quotes. The files live in data/branding/ on the server
 * (never in the code repository) and are only served to signed-in users.
 */
const FILES: Record<string, string> = { logo: "logo.png", stamp: "stamp.png", signature: "signature.png" };

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { name } = await params;
  const file = FILES[name];
  if (!file) return new Response("Not found", { status: 404 });
  const full = path.join(process.cwd(), "data", "branding", file);
  if (!fs.existsSync(full)) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(fs.readFileSync(full)), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } });
}
