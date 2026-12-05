import { AppShell } from "@seo-master/ui";
import { PlatformNotice } from "@/components/PlatformNotice";
import { PlatformSidebar } from "@/components/PlatformSidebar";

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell sidebar={<PlatformSidebar />}>
      <PlatformNotice />
      {children}
    </AppShell>
  );
}
