import { Suspense } from "react";
import { AnalyticsHomeRoute } from "@/components/AnalyticsRoutes";

export const metadata = { title: "YouTube Analytics" };
export default function Page() {
  return <Suspense><AnalyticsHomeRoute /></Suspense>;
}
