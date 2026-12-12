import { AppShell, PageMetaProvider } from "@seo-master/ui";
import { GlobalHeader } from "@/components/GlobalHeader";
import { PlatformNotice } from "@/components/PlatformNotice";
import { PlatformSidebar } from "@/components/PlatformSidebar";
import { ViewPreferences } from "@/components/ViewPreferences";

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <PageMetaProvider>
      <ViewPreferences />
      <AppShell sidebar={<PlatformSidebar />} header={<GlobalHeader />}>
        <PlatformNotice />
        {children}
      </AppShell>
    </PageMetaProvider>
  );
}
