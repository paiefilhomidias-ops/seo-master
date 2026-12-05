import { Suspense } from "react";
import { AdminRoute } from "@/components/AdminRoutes";

export const metadata = { title: "Admin Panel" };
export default function Page() {
  return (
    <Suspense>
      <AdminRoute />
    </Suspense>
  );
}
