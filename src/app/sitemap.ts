import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { isCanonicalHost, publicPages, publicPaths, publicUrl } from "@/lib/public-site";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isCanonicalHost((await headers()).get("host"))) return [];

  return publicPaths.map((path) => ({ url: publicUrl(path), lastModified: publicPages[path].lastModified }));
}
