import { Suspense } from "react";
import { ProjectsHomeRoute } from "@/components/WorkspaceRoutes";

export const metadata = { title: "Projetos" };
export default function Page() {
  return <Suspense><ProjectsHomeRoute /></Suspense>;
}
