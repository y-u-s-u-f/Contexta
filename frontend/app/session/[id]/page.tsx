import LiveConversation from "./LiveConversation";

/**
 * Live conversation screen — the split-screen centerpiece.
 * Patient panel (pink) on top, doctor panel (blue) with all controls on bottom.
 *
 * Server wrapper: resolves the route param, then hands off to the client shell
 * that owns layout state (expand/collapse, flip). State wiring (translate call,
 * high-stakes gate) lands with the live-screen implementation agent.
 */
export default async function LiveConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <LiveConversation sessionId={Number(id)} />;
}
