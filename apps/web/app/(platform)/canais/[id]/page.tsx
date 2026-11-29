import { Suspense } from "react";
import { ChannelRoute } from "@/components/ChannelRoutes";

export const metadata = { title: "Canal" };
export default function Page() {
  return <Suspense><ChannelRoute /></Suspense>;
}
