import { Suspense } from "react";
import { AgentCoreRoute } from "@/components/AgentsRoutes";
export const metadata = { title: "Agent Core" };
export default function Page() {
  return (
    <Suspense>
      <AgentCoreRoute />
    </Suspense>
  );
}
