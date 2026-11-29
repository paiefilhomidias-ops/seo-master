"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArchitectWizard, CHANNEL_TABS, ChannelPage, ChannelsHome, ManualPrintPage, type ChannelTab, type LinkComp } from "@seo-master/module-channels/ui";

const L = Link as unknown as LinkComp;
const useNav = () => {
  const r = useRouter();
  return (h: string) => r.push(h);
};

export const ChannelsHomeRoute = () => <ChannelsHome onNavigate={useNav()} />;
export function ChannelRoute() {
  const { id } = useParams<{ id: string }>();
  const t = useSearchParams().get("tab");
  return <ChannelPage key={id} channelId={id} tab={(CHANNEL_TABS.find((x) => x === t) ?? "visao") as ChannelTab} Link={L} onNavigate={useNav()} />;
}
export function ArchitectRoute() {
  const { id } = useParams<{ id: string }>();
  return <ArchitectWizard key={id} channelId={id} sessionId={useSearchParams().get("s")} Link={L} onNavigate={useNav()} />;
}
export function ManualPrintRoute() {
  const { id } = useParams<{ id: string }>();
  const v = Number(useSearchParams().get("v")) || undefined;
  return <ManualPrintPage channelId={id} version={v} />;
}
