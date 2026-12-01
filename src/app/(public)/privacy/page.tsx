import { publicPageMetadata, repositoryDoc } from "@/lib/public-site";
import { PageUpdated, PublicStructuredData } from "../public-content";
import styles from "../public.module.css";

export const metadata = publicPageMetadata("/privacy");

const heading = "Privacy and provider data handling";

export default function PrivacyPage() {
  return (
    <>
      <PublicStructuredData path="/privacy" heading={heading} />
      <section className={styles.hero}>
        <h1>{heading}</h1>
        <p className={styles.lead}>Cognelle stores Library files and conversations in the workspace. The generation and embedding providers receive the text they need for their respective tasks.</p>
        <PageUpdated path="/privacy" />
      </section>

      <section className={styles.section} aria-labelledby="provider-data">
        <h2 id="provider-data">What goes to an AI provider?</h2>
        <dl className={styles.capabilities}>
          <div>
            <dt>Generation provider</dt>
            <dd>The current question, bounded conversation history, and any retrieved passages or temporary attachment excerpts included with the answer.</dd>
          </div>
          <div>
            <dt>Embedding provider</dt>
            <dd>Extracted Library passages during indexing and question text when semantic retrieval needs a query embedding.</dd>
          </div>
        </dl>
        <p>Review both providers’ policies before using sensitive material. Self-hosting lets the operator choose where the application stores data. The configured provider endpoints determine where text is processed.</p>
      </section>

      <section className={styles.section} aria-labelledby="credentials">
        <h2 id="credentials">How are provider keys handled?</h2>
        <p>Cognelle encrypts stored provider keys on the server. Settings show credential status and masked metadata. Workspace access requires an account with the appropriate membership, and conversations and temporary attachments also check ownership.</p>
        <p><a href={repositoryDoc("docs/security.md")}>Read the credential and workspace security documentation</a>.</p>
      </section>

      <section className={styles.section} aria-labelledby="retention">
        <h2 id="retention">What happens when a source is removed?</h2>
        <p>Temporary attachment text expires after 24 hours. Removing a Library document removes it from the index and makes its saved citations unavailable. Older conversation messages can still contain quotations until you delete the conversation.</p>
        <p>Backup retention depends on the deployment operator. <a href={repositoryDoc("docs/database.md")}>Read the storage and retention notes</a>.</p>
      </section>
    </>
  );
}
