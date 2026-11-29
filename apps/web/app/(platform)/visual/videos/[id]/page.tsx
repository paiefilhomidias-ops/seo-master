import { Suspense } from "react";
import { VideoRoute } from "@/components/VisualRoutes";

export const metadata = { title: "Vídeo" };
export default function Page() {
  return <Suspense><VideoRoute /></Suspense>;
}
