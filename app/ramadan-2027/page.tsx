import type { Metadata } from "next";
import { RamadanForm } from "@/components/ramadan/RamadanForm";
import { RamadanShell } from "@/components/ramadan/RamadanShell";
import styles from "@/components/ramadan/ramadan.module.css";

export const metadata: Metadata = {
  title: "Les Jumelles — Programmation Ramadan 2027",
  description: "Clubs, associations, troupes et sociétés événementielles : réservez vos dates de spectacle pour Ramadan 2027 à la salle Les Jumelles, Monastir.",
};

export default function RamadanPage() {
  return (
    <RamadanShell
      tab="Formulaire public / استمارة المشاركة"
      title={(
        <section className={styles.intro}>
          <h2>Réservez vos dates pour Ramadan 2027</h2>
          <div className={styles.introTexts}>
            <p>Bienvenue à l&apos;espace Les Jumelles. Choisissez les dates et les périodes de vos spectacles, puis envoyez votre demande. La réservation est confirmée après l&apos;accord de l&apos;administration.</p>
            <p className={styles.arabic} lang="ar">مرحباً بكم في فضاء Les Jumelles. اختاروا التواريخ والفترات المناسبة لعروضكم، وابعثولنا طلبكم. الحجز يصبح مؤكّداً بعد موافقة الإدارة.</p>
          </div>
        </section>
      )}
    >
      <RamadanForm />
    </RamadanShell>
  );
}
