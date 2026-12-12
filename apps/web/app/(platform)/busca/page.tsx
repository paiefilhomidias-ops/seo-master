import { Suspense } from "react";
import { GlobalSearchPage } from "@/components/GlobalSearchPage";

export const metadata = { title: "Pesquisar" };
export default function Page() {
  return <Suspense><GlobalSearchPage /></Suspense>;
}
