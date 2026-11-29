import { Suspense } from "react";
import { ChannelsHomeRoute } from "@/components/ChannelRoutes";

export const metadata = { title: "Channel Architect" };
export default function Page() {
  return <Suspense><ChannelsHomeRoute /></Suspense>;
}
