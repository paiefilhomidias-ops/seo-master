import { Suspense } from "react";
import { VisualHomeRoute } from "@/components/VisualRoutes";

export const metadata = { title: "Visual Studio" };
export default function Page() {
  return <Suspense><VisualHomeRoute /></Suspense>;
}
