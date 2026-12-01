import { publicPageMetadata, product, repositoryDoc } from "@/lib/public-site";
import Link from "next/link";
import Image from "next/image";
import styles from "./public.module.css";
import { PublicStructuredData } from "./public-content";

export const metadata = publicPageMetadata("/");

const heading = "AI document chat with source citations";

export default function HomePage() {
  return (
    <>
      <PublicStructuredData path="/" heading={heading} />
      <section className={styles.hero}>
        <h1>{heading}</h1>
        <p className={styles.lead}>{product.description}</p>
        <p>Use it for personal research, project notes, or technical references. Bring an AI provider key and start with ordinary chat, then add sources when you need to check an answer against your own material.</p>
        <div className={styles.actions}>
          <Link href="/workspace" prefetch={false} className={styles.primary}>Open Cognelle</Link>
          <a href={`${product.repository}#run-with-docker-compose`}>Self-host with Docker</a>
        </div>
      </section>

      <figure className={styles.figure}>
        <Image src={product.image.url} width={product.image.width} height={product.image.height}
          sizes="(max-width: 700px) calc(100vw - 32px), 1056px" alt={product.image.alt} />
        <figcaption>Ask a Library question, then open a citation to read the PDF page or extracted passage next to the answer.</figcaption>
      </figure>

      <section className={styles.section} aria-labelledby="features">
        <h2 id="features">What can you do with Cognelle?</h2>
        <dl className={styles.capabilities}>
          <div>
            <dt>Chat with your models</dt>
            <dd>Connect Google Gemini, OpenAI, Anthropic, or another supported provider. Change the generation model without replacing the Library’s embedding model. <a href={repositoryDoc("docs/providers.md")}>Provider and model setup</a></dd>
          </div>
          <div>
            <dt>Ask your Library</dt>
            <dd>Import PDF, UTF-8 plain text, Markdown, DOCX, and CSV. You can also create notes or paste text. Scope a question to individual sources, collections, or all ready documents.</dd>
          </div>
          <div>
            <dt>Inspect the evidence</dt>
            <dd>Knowledge mode requires retrieved support. Open the source behind a citation, or use Cognelle Lab to compare keyword, semantic, and hybrid retrieval. <Link href="/how-it-works">How retrieval and citations work</Link></dd>
          </div>
          <div>
            <dt>Run your own instance</dt>
            <dd>The {product.license}-licensed app runs in a {product.platform.toLowerCase()} and can be self-hosted with Docker Compose, PostgreSQL, and pgvector. <a href={repositoryDoc("docs/runbook.md")}>Self-hosting and operations guide</a></dd>
          </div>
        </dl>
      </section>

      <section className={styles.section} aria-labelledby="requirements">
        <h2 id="requirements">What do I need to get started?</h2>
        <p>{product.browserRequirements} Use the hosted sign-in or provision an account on your own instance. Choose a generation model for chat. Library indexing and retrieval also need an embedding model. In the Library, select Get started to import a document or try the sample PDF.</p>
        <p>Cognelle reads extracted text from supported files. Image-only PDFs need a text layer first, and DOCX and CSV previews show extracted text rather than full layout. Provider billing and data policies depend on the services you connect. <Link href="/privacy">See how Cognelle handles data</Link>.</p>
      </section>
    </>
  );
}
