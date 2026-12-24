# Avance, devis et contrat Ramadan : plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Mise à jour du 24 décembre, demandée par le propriétaire :** l'étape « Acceptée » s'ajoute après « Confirmée ». Une demande confirmée (avance payée) reste jaune ; seule une demande acceptée est rouge. S'ajoutent aussi la liste d'attente et les numéros dans l'ordre. En cas d'écart avec les tâches ci-dessous, la spec fait foi.

**Goal:** une demande Ramadan n'est confirmée qu'avec une avance, et le gérant imprime son devis et son contrat.

**Architecture:** le paiement devient des colonnes de `ramadan_requests`. Une seule action serveur enregistre la fiche et, si demandé, réserve les dates sous le verrou commun. Le PDF du devis, le modèle de contrat et sa fenêtre sont ceux des réservations principales, étendus à plusieurs dates.

**Tech Stack:** Next.js 16, React 19, Prisma 7, PostgreSQL, `@react-pdf/renderer`, `node --test`.

**Spec:** [2026-12-24-ramadan-paiement-design.md](../specs/2026-12-24-ramadan-paiement-design.md)

## Global Constraints

- Aucune donnée effacée : seulement des colonnes ajoutées à `ramadan_requests` (`ADD COLUMN IF NOT EXISTS … NOT NULL DEFAULT …`), identiques dans `prisma/schema.prisma`.
- Contrats Ramadan sous la clé `ramadan-contract:<id>` ; `booking-contract:<id>` ne bouge pas.
- Devis et contrats des réservations principales : même contenu qu'avant.
- Une session Ramadan n'ouvre ni les réservations principales, ni leurs devis et contrats.
- Les actions renvoient `{ success: false, error, sessionExpired }`, elles ne lèvent pas d'erreur.
- Pas de commit ni de push sans demande du propriétaire.

## Review Focus

1. Un onglet resté ouvert enregistre « sans confirmer » une demande confirmée ailleurs → refusé, les dates restent réservées (tâche 1).
2. Un nom écrit en arabe → lisible sur le devis (tâche 2).
3. Une demande de 30 soirées ou plus → le contrat tient sur une page, sans chevauchement (tâche 3).
4. Les dates changent après l'enregistrement du contrat → le contrat rouvert et réenregistré porte les dates actuelles (tâche 3).
5. Une date est prise pendant que la fiche est ouverte → refus, rien n'est enregistré, la saisie reste à l'écran (tâches 1 et 4).

---

### Task 1: Paiement et confirmation côté serveur

**Files:** Modify `prisma/schema.prisma`, `lib/server/ramadan.ts`, `lib/ramadan.ts`, `app/actions/ramadan.ts`, `tests/helpers.cjs` · Test `tests/ramadan.test.cjs`

**Interfaces — Produces:**
- Colonnes `totalPrice`, `advancePayment`, `remainingAmount` (`Float @default(0)`), `privateNotes` (`String @default("")`). `adminNotes` reste l'historique automatique.
- `interface RamadanRequestEdit { slots: RamadanSlot[]; person: string; organization: string; phone: string; email: string; eventType: string; technicalNeeds: string; totalPrice: number; advancePayment: number; privateNotes: string }`
- `validateRamadanEdit(input: unknown, confirming: boolean): { valid: true; data: RamadanRequestEdit } | { valid: false; error: string }`
- `RamadanRequest` gagne `totalPrice`, `advancePayment`, `remainingAmount`, `privateNotes` ; `RamadanAdminData` gagne `ownerPhone: string`.
- `saveRamadanRequestAction(id: number, input: RamadanRequestEdit, status: "pending" | "confirmed", openedAt: string)` remplace `acceptRamadanRequestAction`. « confirmed » exige l'avance sans réserver ; `updateRamadanRequestStatusAction(id, "accepted")` réserve les dates.

- [ ] **Tests qui échouent :**
  - « confirming needs an advance » : avance `0`, `NaN`, `-5` ou absente → erreur `/avance est obligatoire/`, statut `pending`, période `pending` ; avance `400` sur `1200` → `accepted`, `remainingAmount === 800`, période `booked` dans les deux calendriers.
  - Prix `0` → `/prix total/` ; avance `1500` sur `1200` → `/dépasser le prix/`.
  - Enregistrer sans confirmer : prix et dates enregistrés, statut `pending`, période `pending`.
  - Retour en attente : période `pending`, prix et avance conservés, dates réservées reprises comme dates demandées, dates précédentes dans l'historique.
  - Review Focus 1 : `saveRamadanRequestAction(1, …, "pending")` sur une demande `accepted` → `/déjà confirmée/`, période toujours `booked`.
  - Review Focus 5 : date prise → `/Déjà réservé/` et `totalPrice` en base inchangé.
- [ ] **Construire**, adapter les appels existants des tests, puis `node --test tests/ramadan.test.cjs` → tout passe.

### Task 2: Devis PDF

**Files:** Create `lib/server/pdf.ts`, `app/api/admin/ramadan/[id]/devis/route.ts` · Modify `components/booking/InvoicePDF.tsx`, `app/api/admin/bookings/[id]/devis/route.ts` · Test `tests/ramadan.test.cjs`

**Interfaces — Produces:** `readLogoDataUri(request: Request): Promise<string>`, `sanitizeFileName(value: string): string`, `pdfResponse(buffer: Buffer, filename: string, disposition: "attachment" | "inline"): Response`, `parseRouteId(id: string): number | null`. `InvoiceBooking` gagne `organization?: string` et `ramadanSlots?: RamadanSlot[]`.

- [ ] **Tests qui échouent :** sans session → 401 ; session Ramadan → 200, `application/pdf`, `Devis_RAM-…` ; la même session sur `/api/admin/bookings/1/devis` → 401 ; id invalide → 400 ; demande supprimée → 404 ; prix à 0 → 409. Le devis contient chaque date et la partie française du type d'événement. Review Focus 2 : un nom arabe embarque la police Tajawal.
- [ ] **Construire.** Les textes contenant de l'arabe utilisent Tajawal (sans italique). Dates groupées par jour : « 12 février 2027 : Matin, Soirée ».
- [ ] `node --test tests/ramadan.test.cjs` → tout passe ; le devis principal garde le même texte.

### Task 3: Contrat

**Files:** Create `app/api/admin/ramadan/[id]/contrat/route.ts` · Modify `lib/contracts.ts`, `lib/server/contracts.ts`, `app/actions/contract.ts`, `next.config.ts` · Test `tests/contracts.test.cjs`, `tests/ramadan.test.cjs`

**Interfaces — Produces:**
- `ContractData.slots?: RamadanSlot[]` (absent pour les réservations principales).
- `createRamadanContractDraft(request: RamadanRequest, slots: RamadanSlot[], ownerPhone?: string): ContractData`, `withContractSlots(data: ContractData, slots: RamadanSlot[]): ContractData` (dates, début et fin).
- `getRamadanContractAction(requestId: number)`, `saveRamadanContractAction(requestId: number, input: unknown)` : mêmes retours que les actions principales, accès Ramadan.

- [ ] **Tests qui échouent :** clause 2 avec chaque date et sa période ; contrat refusé si la demande n'est pas confirmée ; enregistré sous `ramadan-contract:1` ; Review Focus 4 : les dates viennent du serveur, jamais du navigateur ; Review Focus 3 : 30 soirées, puis les 120 créneaux → une page, les clauses finissent avant la mention des deux copies.
- [ ] **Construire**, ajouter `/api/admin/ramadan/*/contrat` à `outputFileTracingIncludes`, puis `node --test tests/contracts.test.cjs tests/ramadan.test.cjs` → tout passe.

### Task 4: Écrans

**Files:** Create `components/ramadan/RamadanRequestForm.tsx` · Modify `components/ramadan/RamadanAdminPanel.tsx`, `components/ramadan/ramadan.module.css`, `components/admin/ContractModal.tsx`, `components/admin/AdminDashboardClient.tsx`

**Interfaces — Produces:** `ContractModal({ source, onClose }: { source: ContractSource; onClose: () => void })` avec `ContractSource { id, dossierNum, draft, load, save, pdfUrl, slots? }`, et `bookingContractSource(booking, ownerPhone?)`, `ramadanContractSource(request, slots, ownerPhone?)`.

- [ ] Fiche dans la carte : créneaux, coordonnées, type d'événement, prix, avance, reste, besoins techniques, notes privées. Boutons « Confirmer la réservation », « Enregistrer sans confirmer » (demande en attente), « Annuler ». Une erreur garde la saisie.
- [ ] Carte : « Prix · Payé · Reste », ou « Avance à compléter » ; boutons Devis PDF (dès qu'un prix existe) et Contrat (confirmée). Créneaux d'une demande confirmée en rouge. Après confirmation, la liste montre « Confirmées ».
- [ ] La fenêtre du contrat s'affiche hors du style Ramadan (portail) ; pour Ramadan, les dates y sont en lecture seule.
- [ ] `npx tsc --noEmit` et `npx eslint` → 0 erreur.

### Task 5: Vérification réelle et README

**Files:** Modify `README.md`

- [ ] Copie isolée, base PostgreSQL locale : table déjà créée par la version précédente + une demande acceptée sans avance → colonnes ajoutées, lignes intactes, schéma identique à Prisma.
- [ ] Navigateur (ordinateur et mobile, les deux espaces) : demande → jaune ; confirmation sans avance refusée ; avec avance → rouge dans les deux calendriers ; devis et contrat téléchargés et relus à l'image ; retour en attente → jaune, prix conservé ; confirmations simultanées → une seule passe.
- [ ] Parcours existants rejoués sans régression, puis relecture du diff par un relecteur neuf.
