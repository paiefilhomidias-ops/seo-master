import { Suspense } from "react";
import { SpyChannelRoute } from "@/components/SpyRoutes";

export const metadata = { title: "Canal — SpySEO" };
export default function Page() {
  return <Suspense><SpyChannelRoute /></Suspense>;
}
