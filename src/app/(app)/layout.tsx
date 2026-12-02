import { Nav } from "@/components/Nav";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth";
import { navBadges } from "@/lib/services/reminders";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const badges = await navBadges(await getDb(), user);
  return (
    <>
      <Nav user={user} badges={badges} />
      <main className="mx-auto max-w-7xl p-3 sm:p-4">{children}</main>
    </>
  );
}
