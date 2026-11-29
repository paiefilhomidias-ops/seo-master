import { Suspense } from "react";
import { CompositionRoute } from "@/components/VisualRoutes";

export const metadata = { title: "Composição" };
export default function Page() {
  return <Suspense><CompositionRoute /></Suspense>;
}
