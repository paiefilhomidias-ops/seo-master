"use client";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChannelPage, SpyHome } from "@seo-master/module-spyseo/ui";

const useNav = () => {
  const r = useRouter();
  return (h: string) => r.push(h);
};

export const SpyHomeRoute = () => <SpyHome onNavigate={useNav()} />;
export function SpyChannelRoute() {
  const { id } = useParams<{ id: string }>();
  const aba = useSearchParams().get("aba");
  return <ChannelPage key={id} id={id} onNavigate={useNav()} initialTab={aba} />;
}
