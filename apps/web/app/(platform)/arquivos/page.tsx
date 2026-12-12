import { Suspense } from "react";
import { FilesRoute } from "@/components/FilesRoutes";

export const metadata = { title: "Arquivos" };
export default function Page() {
  return <Suspense><FilesRoute /></Suspense>;
}
