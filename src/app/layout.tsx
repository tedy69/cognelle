import type { Metadata, Viewport } from "next";
import { themeScript } from "@/components/workspace/theme";
import { product } from "@/lib/public-site";
import "./globals.css";

export const viewport: Viewport = { viewportFit: "cover", interactiveWidget: "resizes-content" };

export const metadata: Metadata = {
  title: { default: product.name, template: `%s | ${product.name}` },
  applicationName: product.name,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang={product.language} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
