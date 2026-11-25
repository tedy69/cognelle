import type { Metadata, Viewport } from "next";
import { themeScript } from "@/components/workspace/theme";
import "./globals.css";

export const viewport: Viewport = { viewportFit: "cover", interactiveWidget: "resizes-content" };

export const metadata: Metadata = {
  title: { default: "Cognelle", template: "%s | Cognelle" },
  description: "A self-hosted AI knowledge workspace that turns documents into searchable, connected intelligence.",
  applicationName: "Cognelle",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
