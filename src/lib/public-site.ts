import type { Metadata } from "next";

export const product = {
  name: "Cognelle",
  description: "Cognelle is an open-source AI knowledge workspace for multi-model chat and document questions with citations you can open and inspect.",
  hostedOrigin: "https://cognelle.169-58-68-189.sslip.io",
  repository: "https://github.com/tedy69/cognelle",
  creator: {
    name: "Mochammad Tedy Fazrin",
    id: "https://tedyfazrin.com#person",
    project: "https://tedyfazrin.com/en-US/projects/cognelle/",
  },
  image: {
    url: "/images/cognelle-workspace.webp",
    width: 1800,
    height: 975,
    alt: "Cognelle Ask shows a cited answer alongside the referenced PDF page in Sources.",
  },
  language: "en",
  license: "MIT",
  platform: "Web browser",
  browserRequirements: "The workspace requires JavaScript.",
  category: "ProductivityApplication",
} as const;

export const publicPages = {
  "/": {
    title: "Cognelle | AI document chat with source citations",
    description: product.description,
    lastModified: "2026-12-01",
  },
  "/how-it-works": {
    title: "How Cognelle retrieves and cites documents",
    description: "Follow a document through Cognelle’s Library, embeddings, hybrid retrieval, and citation checks. See when Knowledge mode abstains.",
    lastModified: "2026-12-01",
  },
  "/privacy": {
    title: "Privacy and provider data handling | Cognelle",
    description: "See what Cognelle stores, what goes to your AI providers, how provider keys are handled, and what happens when you delete a source.",
    lastModified: "2026-12-01",
  },
} as const;

export type PublicPath = keyof typeof publicPages;

export const publicPaths = Object.keys(publicPages) as PublicPath[];
export const privateMetadata = { robots: { index: false, follow: false } } satisfies Metadata;
export const privateRoutePatterns = [
  "/login", "/signup", "/workspace", "/w/:path*", "/api/:path*", "/samples/:path*",
];
export const crawlExcludedPaths = ["/api/", "/w/"];

export const siteOrigin = new URL(process.env.NEXT_PUBLIC_COGNELLE_SITE_ORIGIN || product.hostedOrigin);

if (siteOrigin.protocol !== "https:" || siteOrigin.port || siteOrigin.username || siteOrigin.password ||
    siteOrigin.pathname !== "/" || siteOrigin.search || siteOrigin.hash) {
  throw new Error("NEXT_PUBLIC_COGNELLE_SITE_ORIGIN must be an HTTPS origin.");
}

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const canonicalHostPattern = `${escapePattern(siteOrigin.host)}(?::443)?`;
const canonicalHost = new RegExp(`^${canonicalHostPattern}$`);

export function isCanonicalHost(host: string | null) {
  return canonicalHost.test(host ?? "");
}

export function publicUrl(path: PublicPath | "/sitemap.xml" | typeof product.image.url) {
  return new URL(path, siteOrigin).href;
}

export function publicPageMetadata(path: PublicPath): Metadata {
  const { title, description } = publicPages[path];

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: publicUrl(path) },
    openGraph: {
      type: "website",
      locale: "en_US",
      siteName: product.name,
      title,
      description,
      url: publicUrl(path),
      images: [{ ...product.image, url: publicUrl(product.image.url) }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [{ ...product.image, url: publicUrl(product.image.url) }],
    },
  };
}

export function repositoryDoc(file: string) {
  return `${product.repository}/blob/main/${file}`;
}
