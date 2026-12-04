import { Suspense } from "react";
import { AutomationRoute } from "@/components/AutomationRoutes";

export const metadata = { title: "Automação" };
export default function Page() {
  return (
    <Suspense>
      <AutomationRoute />
    </Suspense>
  );
}
