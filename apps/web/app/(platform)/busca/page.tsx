import { Suspense } from "react";
import { SearchRoute } from "@/components/WorkspaceRoutes";

export const metadata = { title: "Pesquisar" };
export default function Page() {
  return <Suspense><SearchRoute /></Suspense>;
}
