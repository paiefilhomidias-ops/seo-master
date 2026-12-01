import { Suspense } from "react";
import { SpyHomeRoute } from "@/components/SpyRoutes";

export const metadata = { title: "SpySEO" };
export default function Page() {
  return <Suspense><SpyHomeRoute /></Suspense>;
}
