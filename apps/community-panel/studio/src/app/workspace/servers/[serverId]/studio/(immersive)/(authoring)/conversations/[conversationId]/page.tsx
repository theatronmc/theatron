import { ConversationScreen } from "@/features/studio-flow/public";

export default async function StudioConversationPage({
  params,
}: Readonly<{ params: Promise<{ conversationId: string }> }>) {
  const { conversationId } = await params;
  return <ConversationScreen conversationId={conversationId} />;
}
