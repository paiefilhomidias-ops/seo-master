"use client";
import { useParams, useRouter } from "next/navigation";
import { ChannelPage, SpyHome } from "@seo-master/module-spyseo/ui";

const useNav = () => {
  const r = useRouter();
  return (h: string) => r.push(h);
};

export const SpyHomeRoute = () => <SpyHome onNavigate={useNav()} />;
export function SpyChannelRoute() {
  const { id } = useParams<{ id: string }>();
  return <ChannelPage key={id} id={id} onNavigate={useNav()} />;
}
