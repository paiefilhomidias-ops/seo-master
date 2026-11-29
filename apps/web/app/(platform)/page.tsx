import { Suspense } from "react";
import { WorkspaceChatRoute } from "@/components/WorkspaceRoutes";

export const metadata = { title: "AI Workspace" };
export default function HomePage() {
  return <Suspense><WorkspaceChatRoute /></Suspense>;
}
