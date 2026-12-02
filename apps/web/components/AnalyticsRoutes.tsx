"use client";
import { useCallback } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AnalyticsHome, ConnectionPage, VideoPage } from "@seo-master/module-analytics/ui";

const useNav = () => {
  const r = useRouter();
  return useCallback((h: string) => r.push(h), [r]);
};

export function AnalyticsHomeRoute() {
  const sp = useSearchParams();
  return <AnalyticsHome onNavigate={useNav()} query={{ conectado: sp.get("conectado"), erro: sp.get("erro"), reconectado: sp.get("reconectado") }} />;
}
export function AnalyticsConnectionRoute() {
  const { id } = useParams<{ id: string }>();
  return <ConnectionPage key={id} id={id} onNavigate={useNav()} />;
}
export function AnalyticsVideoRoute() {
  const { id, videoId } = useParams<{ id: string; videoId: string }>();
  return <VideoPage key={`${id}-${videoId}`} connectionId={id} videoId={videoId} onNavigate={useNav()} />;
}
