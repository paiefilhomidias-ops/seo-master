"use client";
import { useParams, useSearchParams } from "next/navigation";
import { FilesHome, SharedLinkPage } from "@seo-master/module-files/ui";

export function FilesRoute() {
  const f = useSearchParams().get("f");
  return <FilesHome initialFileId={f && /^[0-9a-f-]{36}$/i.test(f) ? f : null} />;
}
export function SharedLinkRoute() {
  const { token } = useParams<{ token: string }>();
  return <SharedLinkPage token={token} />;
}
