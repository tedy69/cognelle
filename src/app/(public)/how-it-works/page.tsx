import Link from "next/link";
import { publicPageMetadata, repositoryDoc } from "@/lib/public-site";
import { PageUpdated, PublicStructuredData } from "../public-content";
import styles from "../public.module.css";

export const metadata = publicPageMetadata("/how-it-works");

const heading = "How Cognelle retrieves and cites documents";

export default function HowItWorksPage() {
  return (
    <>
      <PublicStructuredData path="/how-it-works" heading={heading} />
      <section className={styles.hero}>
        <h1>{heading}</h1>
        <p className={styles.lead}>Cognelle uses retrieval-augmented generation (RAG) to answer a Library question with passages from the sources you select. Citations open the page or text that supported the answer.</p>
        <PageUpdated path="/how-it-works" />
      </section>

      <section className={styles.section} aria-labelledby="ingestion">
        <h2 id="ingestion">From a file to a searchable passage</h2>
        <ol>
          <li>Import a file, write a note, or paste text into the Library. A background worker extracts sections and keeps page numbers for PDFs.</li>
          <li>The worker splits the extracted text into passages. The workspace’s embedding model turns those passages into vectors that Cognelle stores in PostgreSQL with pgvector.</li>
          <li>The source becomes ready when the indexed version is published. Pick that source, a collection, or your whole ready Library when asking a question.</li>
        </ol>
        <p>Temporary chat attachments use bounded extracted text and expire after 24 hours. Import the same file into the Library if you want to keep and search it across conversations.</p>
      </section>

      <section className={styles.section} aria-labelledby="retrieval">
        <h2 id="retrieval">What does hybrid retrieval do?</h2>
        <p>Keyword search uses PostgreSQL full-text search. Semantic search ranks passages by cosine distance from the question embedding. Hybrid search combines the two rankings with reciprocal rank fusion so an exact term or a differently worded passage can surface.</p>
        <p>For example, a question about a release cutoff might match an exact checklist title and retrieve a differently worded passage about the final sign-off. Cognelle Lab lets you compare the result order and timing for keyword, semantic, and hybrid searches against the same sources.</p>
      </section>

      <section className={styles.section} aria-labelledby="citations">
        <h2 id="citations">When will Cognelle cite a source?</h2>
        <p>Knowledge mode requires retrieved evidence and reports insufficient evidence if it cannot produce supported paragraphs. Auto uses intent and source signals to decide when to look in the Library. General answers with your selected model and bypasses the Library index.</p>
        <p>Cognelle assigns numbered references to retrieved passages and checks those references in the answer. A valid citation identifies a real passage. Compare the model’s interpretation with the passage when accuracy matters.</p>
        <p>If Cognelle cannot find an answer, check that the document is ready, expand the source scope, or try your exact wording in Cognelle Lab. Scanned PDFs need a text layer before indexing.</p>
        <p><a href={repositoryDoc("docs/architecture.md")}>Read the retrieval architecture</a> · <Link href="/privacy">See what data each provider receives</Link></p>
      </section>
    </>
  );
}
