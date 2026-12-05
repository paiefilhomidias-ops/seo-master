"use client";
import { useSearchParams } from "next/navigation";
import { MarketingHome } from "@seo-master/module-marketing/ui";

export function MarketingRoute() {
  const aba = useSearchParams().get("aba") ?? undefined;
  return <MarketingHome initialTab={aba} />;
}
