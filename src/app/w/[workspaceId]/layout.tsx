import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import { privateMetadata } from "@/lib/public-site";
import { requireWorkspace } from "@/server/auth";
import { AppError } from "@/server/errors";

export const metadata = { title: "Workspace", ...privateMetadata };

export default async function WorkspaceLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  const access = await requireWorkspace(await headers(), workspaceId).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 401) redirect("/login");
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  return (
    <WorkspaceShell workspace={{ id: access.workspace.id, name: access.workspace.name }}
      user={{ name: access.user.name, email: access.user.email }}>
      {children}
    </WorkspaceShell>
  );
}
