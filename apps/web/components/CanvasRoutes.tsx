"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { CanvasBoard, CanvasHome, TemplateEditorPage, TemplatesPage, type LinkComp } from "@seo-master/module-canvas/ui";

const L = Link as unknown as LinkComp;

function useNav() {
  const router = useRouter();
  return (href: string) => router.push(href);
}

export const CanvasHomeRoute = () => <CanvasHome Link={L} onNavigate={useNav()} />;
export function CanvasBoardRoute() {
  const { id } = useParams<{ id: string }>();
  return <CanvasBoard projectId={id} Link={L} onNavigate={useNav()} />;
}
export const TemplatesRoute = () => <TemplatesPage Link={L} onNavigate={useNav()} />;
export function TemplateEditorRoute() {
  const { id } = useParams<{ id: string }>();
  return <TemplateEditorPage templateId={id} Link={L} />;
}
