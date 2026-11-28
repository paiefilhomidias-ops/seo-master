import { Suspense } from "react";
import { ShortsLibraryRoute } from "@/components/ShortsRoutes";
export const metadata = { title: "Shorts Architect" };
export default function Page() { return <Suspense><ShortsLibraryRoute /></Suspense>; }
