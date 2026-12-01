import { product, publicPages, publicUrl, type PublicPath } from "@/lib/public-site";
import styles from "./public.module.css";

const contentDate = new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" });

export function PageUpdated({ path }: { path: Exclude<PublicPath, "/"> }) {
  const { lastModified } = publicPages[path];
  return <p className={styles.updated}>Updated <time dateTime={lastModified}>{contentDate.format(new Date(lastModified))}</time></p>;
}

export function PublicStructuredData({ path, heading }: { path: PublicPath; heading: string }) {
  const home = publicUrl("/");
  const url = publicUrl(path);
  const applicationId = `${home}#app`;
  const websiteId = `${home}#website`;
  const pageId = `${url}#page`;
  const page = {
    "@type": "WebPage",
    "@id": pageId,
    url,
    name: heading,
    description: publicPages[path].description,
    inLanguage: product.language,
    isPartOf: { "@id": websiteId },
    ...(path === "/"
      ? { mainEntity: { "@id": applicationId } }
      : { about: { "@id": applicationId }, dateModified: publicPages[path].lastModified }),
  };

  const graph = path === "/" ? [
    {
      "@type": "WebSite",
      "@id": websiteId,
      url: home,
      name: product.name,
      inLanguage: product.language,
      publisher: { "@id": product.creator.id },
    },
    {
      "@type": "WebApplication",
      "@id": applicationId,
      url: home,
      name: product.name,
      description: product.description,
      creator: { "@type": "Person", "@id": product.creator.id, name: product.creator.name },
      applicationCategory: product.category,
      browserRequirements: product.browserRequirements,
      softwareHelp: { "@id": publicUrl("/how-it-works") + "#page" },
      mainEntityOfPage: { "@id": pageId },
      sameAs: product.repository,
      image: publicUrl(product.image.url),
    },
    page,
  ] : [page];

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c"),
      }}
    />
  );
}
