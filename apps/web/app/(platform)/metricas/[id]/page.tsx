import { Suspense } from "react";
import { AnalyticsConnectionRoute } from "@/components/AnalyticsRoutes";

export const metadata = { title: "Canal — YouTube Analytics" };
export default function Page() {
  return <Suspense><AnalyticsConnectionRoute /></Suspense>;
}
