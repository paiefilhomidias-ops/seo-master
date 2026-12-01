import { Suspense } from "react";
import { KnowledgeHomeRoute } from "@/components/KnowledgeRoutes";

export const metadata = { title: "SEO Knowledge Studio" };
export default function Page() {
  return <Suspense><KnowledgeHomeRoute /></Suspense>;
}
