import VisitSummary from "@/components/VisitSummary";
import type { Session } from "@/lib/types";

/**
 * Visit summary screen — end-of-visit recap holding the full history.
 *
 * STUB: passes an empty session shell. Fetching via getSession(sessionId) and
 * export lands with the summary implementation agent.
 */
export default async function VisitSummaryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const sessionId = Number(id);

  const emptySession: Session = {
    id: sessionId,
    source_lang: "en",
    target_lang: "fr",
    specialty: null,
    created_at: null,
    translations: [],
  };

  return (
    <main className="min-h-screen p-6">
      <VisitSummary session={emptySession} />
    </main>
  );
}
