import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { crawlExcludedPaths, isCanonicalHost, publicUrl } from "@/lib/public-site";

export default async function robots(): Promise<MetadataRoute.Robots> {
  if (!isCanonicalHost((await headers()).get("host"))) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }

  return {
    rules: { userAgent: "*", allow: "/", disallow: crawlExcludedPaths },
    sitemap: publicUrl("/sitemap.xml"),
  };
}
