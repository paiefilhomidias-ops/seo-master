"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AdminHome } from "@seo-master/module-admin/ui";

export function AdminRoute() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  return (
    <AdminHome
      Link={Link as never}
      initialTab={params.get("aba") ?? undefined}
      onTabChange={(id) => router.replace(`${path}?aba=${id}`, { scroll: false })}
    />
  );
}
