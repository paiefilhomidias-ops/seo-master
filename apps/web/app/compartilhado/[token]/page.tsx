import { Suspense } from "react";
import { SharedLinkRoute } from "@/components/FilesRoutes";

export const metadata = { title: "Arquivo compartilhado", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default function Page() {
  return <Suspense><SharedLinkRoute /></Suspense>;
}
