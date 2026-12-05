import { Suspense } from "react";
import { BillingAdminRoute } from "@/components/PlansRoutes";

export const metadata = { title: "Planos e cobrança" };
export default function Page() {
  return (
    <Suspense>
      <BillingAdminRoute />
    </Suspense>
  );
}
