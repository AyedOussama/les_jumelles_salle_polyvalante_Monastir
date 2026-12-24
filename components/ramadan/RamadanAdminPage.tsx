"use client";

import { useState, type FormEvent } from "react";
import { getRamadanAdminDataAction, loginRamadanAdminAction, logoutRamadanAdminAction } from "@/app/actions/ramadan";
import { RamadanAdminPanel } from "./RamadanAdminPanel";
import { useRamadanAdmin } from "./useRamadanAdmin";
import styles from "./ramadan.module.css";

export function RamadanAdminPage({ initiallyConnected }: { initiallyConnected: boolean }) {
  const [connected, setConnected] = useState(initiallyConnected);
  const admin = useRamadanAdmin(connected);

  if (!connected) return <LoginPanel onConnected={() => setConnected(true)} />;

  return (
    <>
      {admin.sessionExpired && (
        // Without reloading the page: a sheet being filled in stays open.
        <LoginPanel expired onConnected={() => void admin.run(getRamadanAdminDataAction)} />
      )}
      <RamadanAdminPanel
        admin={admin}
        actions={(
          <>
            <a className={styles.tab} href="/ramadan-2027" target="_blank">Voir le formulaire public</a>
            <button
              type="button"
              className={styles.secondary}
              onClick={async () => {
                await logoutRamadanAdminAction();
                window.location.reload();
              }}
            >
              Se déconnecter / خروج
            </button>
          </>
        )}
      />
    </>
  );
}

function LoginPanel({ onConnected, expired = false }: { onConnected: () => void; expired?: boolean }) {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setLoading(true);
    setError("");
    try {
      const result = await loginRamadanAdminAction(String(fields.get("username")), String(fields.get("password")));
      if (result.success) {
        onConnected();
        return;
      }
      setError(result.error);
    } catch {
      setError("Connexion impossible. Rechargez la page et réessayez. / تعذر الاتصال.");
    }
    setLoading(false);
  };

  return (
    <form className={`${styles.panel} ${styles.login}`} onSubmit={handleSubmit}>
      <h3>Accès Administration / دخول الإدارة</h3>
      <p className={styles.hint}>
        {expired ? "Votre session a expiré. Reconnectez-vous pour continuer." : "Espace réservé à l'équipe Les Jumelles."}
      </p>
      <label className={styles.label} htmlFor="ramadan-username">Nom d&apos;utilisateur / اسم المستخدم</label>
      <input id="ramadan-username" name="username" autoComplete="username" autoCapitalize="none" autoFocus={expired} required />
      <label className={styles.label} htmlFor="ramadan-password">Mot de passe / كلمة السر</label>
      <input id="ramadan-password" name="password" type="password" autoComplete="current-password" placeholder="Mot de passe" required />
      <button className={styles.primary} type="submit" disabled={loading}>
        {loading ? "Vérification..." : "Se connecter / دخول"}
      </button>
      {error && <div className={`${styles.notice} ${styles.error}`} role="alert"><p>{error}</p></div>}
    </form>
  );
}
