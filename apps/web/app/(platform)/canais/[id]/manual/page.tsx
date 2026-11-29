import { Suspense } from "react";
import { ManualPrintRoute } from "@/components/ChannelRoutes";

export const metadata = { title: "Manual de Identidade" };
export default function Page() {
  return <Suspense><ManualPrintRoute /></Suspense>;
}
