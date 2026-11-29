import { Suspense } from "react";
import { ProjectRoute } from "@/components/WorkspaceRoutes";

export const metadata = { title: "Projeto" };
export default function Page() {
  return <Suspense><ProjectRoute /></Suspense>;
}
