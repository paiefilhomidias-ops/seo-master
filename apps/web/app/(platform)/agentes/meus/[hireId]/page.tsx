import { Suspense } from "react";
import { HireRoute } from "@/components/AgentsRoutes";
export const metadata = { title: "Meus Agentes" };
export default function Page() { return <Suspense><HireRoute /></Suspense>; }
