"use client";
import { useSearchParams } from "next/navigation";
import { BillingAdmin, PlansHome } from "@seo-master/module-plans/ui";

export function PlansRoute() {
  const p = useSearchParams();
  return <PlansHome initialTab={p.get("aba") ?? undefined} paymentId={p.get("pagamento") ?? undefined} />;
}
export function BillingAdminRoute() {
  return <BillingAdmin initialTab={useSearchParams().get("aba") ?? undefined} />;
}
