import { Suspense } from "react";
import { AssetRoute } from "@/components/VisualRoutes";

export const metadata = { title: "Recurso visual" };
export default function Page() {
  return <Suspense><AssetRoute /></Suspense>;
}
