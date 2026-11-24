import { notFound, redirect } from "next/navigation";

export default async function WorkspacePage({
  params,
}: {
  params: Promise<{ workspaceId: string; section?: string[] }>;
}) {
  const { workspaceId, section } = await params;
  if (!section?.length) redirect(`/w/${workspaceId}/chat`);
  if (section.length !== 1 || !["chat", "library", "lab", "settings"].includes(section[0])) notFound();
  return null;
}
