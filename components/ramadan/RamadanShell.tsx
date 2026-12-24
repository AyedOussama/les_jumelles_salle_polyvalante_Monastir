import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import styles from "./ramadan.module.css";

export function RamadanShell({ title, tab, children }: { title?: ReactNode; tab: string; children: ReactNode }) {
  return (
    <div className={`${styles.root} ${styles.page}`}>
      <header className={styles.header}>
        <div className={`${styles.wrap} ${styles.brand}`}>
          <Link href="/" className={styles.logo} aria-label="Retour au site Les Jumelles">
            <Image src="/ramadan-logo.webp" alt="Logo Les Jumelles" width={104} height={104} priority />
          </Link>
          <div>
            <h1>LES JUMELLES</h1>
            <p>Salle Polyvalente · Programmation Ramadan 2027</p>
          </div>
        </div>
      </header>
      <main className={styles.main}>
        {title}
        <div className={styles.tabs}>
          <span className={`${styles.tab} ${styles.tabActive}`} style={{ cursor: "default" }}>{tab}</span>
        </div>
        {children}
      </main>
      <footer className={styles.footer}>LES JUMELLES · Salle Polyvalente · Monastir</footer>
    </div>
  );
}
