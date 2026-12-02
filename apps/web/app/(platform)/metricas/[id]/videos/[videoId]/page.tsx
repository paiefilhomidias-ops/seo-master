import { Suspense } from "react";
import { AnalyticsVideoRoute } from "@/components/AnalyticsRoutes";

export const metadata = { title: "Vídeo — YouTube Analytics" };
export default function Page() {
  return <Suspense><AnalyticsVideoRoute /></Suspense>;
}
