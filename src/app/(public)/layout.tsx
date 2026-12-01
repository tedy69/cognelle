import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "@/components/workspace/brand";
import { product } from "@/lib/public-site";
import styles from "./public.module.css";

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.site}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className={styles.header}>
        <Link className={styles.brand} href="/" aria-label="Cognelle home">
          <Brand />
        </Link>
        <nav aria-label="Main">
          <Link href="/how-it-works">How it works</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/workspace" prefetch={false}>Open workspace</Link>
        </nav>
      </header>
      <main id="main-content" className={styles.content} tabIndex={-1}>{children}</main>
      <footer className={styles.footer}>
        <p>{product.name} was built by <a href={product.creator.project}>{product.creator.name}</a>.</p>
        <a href={product.repository}>{product.name} on GitHub</a>
      </footer>
    </div>
  );
}
