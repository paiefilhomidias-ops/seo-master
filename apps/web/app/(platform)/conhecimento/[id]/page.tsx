import { Suspense } from "react";
import { LibraryRoute } from "@/components/KnowledgeRoutes";

export const metadata = { title: "Biblioteca de conhecimento" };
export default function Page() {
  return <Suspense><LibraryRoute /></Suspense>;
}
