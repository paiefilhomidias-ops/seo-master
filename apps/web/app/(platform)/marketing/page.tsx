import { Suspense } from "react";
import { MarketingRoute } from "@/components/MarketingRoutes";

export const metadata = { title: "Marketing AI" };
export default function Page() {
  return (
    <Suspense>
      <MarketingRoute />
    </Suspense>
  );
}
