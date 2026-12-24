import type { Metadata } from "next";
import { RamadanAdminPage } from "@/components/ramadan/RamadanAdminPage";
import { RamadanShell } from "@/components/ramadan/RamadanShell";
import { hasRamadanAccess } from "@/lib/server/session";

export const metadata: Metadata = {
  title: "Les Jumelles — Administration Ramadan 2027",
  description: "Espace privé de gestion des demandes Ramadan 2027.",
};

export default async function AdminRamadanPage() {
  return (
    <RamadanShell tab="Administration / الإدارة">
      <RamadanAdminPage initiallyConnected={await hasRamadanAccess()} />
    </RamadanShell>
  );
}
