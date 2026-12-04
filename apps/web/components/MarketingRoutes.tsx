"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AdminPanel, MarketingHome } from "@seo-master/module-marketing/ui";

export function MarketingRoute() {
  const aba = useSearchParams().get("aba") ?? undefined;
  return <MarketingHome initialTab={aba} />;
}
export function AdminPanelRoute() {
  return <AdminPanel Link={Link as never} />;
}
