import { Suspense } from "react";
import { WorkspaceHubRoute } from "@/components/WorkspaceRoutes";

export const metadata = { title: "SEO Master Workspace" };
export default function Page() {
  return <Suspense><WorkspaceHubRoute /></Suspense>;
}
