import { Suspense } from "react";
import { ArchitectRoute } from "@/components/ChannelRoutes";

export const metadata = { title: "Channel Architect" };
export default function Page() {
  return <Suspense><ArchitectRoute /></Suspense>;
}
