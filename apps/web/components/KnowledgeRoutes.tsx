"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { KnowledgeHome, LibraryPage, type LinkComp } from "@seo-master/module-knowledge/ui";

const L = Link as unknown as LinkComp;
const useNav = () => {
  const r = useRouter();
  return (h: string) => r.push(h);
};

export const KnowledgeHomeRoute = () => <KnowledgeHome onNavigate={useNav()} />;
export function LibraryRoute() {
  const { id } = useParams<{ id: string }>();
  return <LibraryPage key={id} libraryId={id} Link={L} onNavigate={useNav()} />;
}
