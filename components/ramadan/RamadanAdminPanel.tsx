"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  blockRamadanPeriodsAction,
  deleteRamadanRequestAction,
  saveRamadanRequestAction,
  unblockRamadanPeriodAction,
  updateRamadanRequestStatusAction,
} from "@/app/actions/ramadan";
import { ContractModal } from "@/components/admin/ContractModal";
import { ramadanContractSource } from "@/components/admin/contractSources";
import { useToast } from "@/lib/context/ToastContext";
import { downloadPdf } from "@/lib/downloadPdf";
import {
  RAMADAN_DAYS,
  RAMADAN_PERIODS,
  RAMADAN_PERIOD_LABELS,
  RAMADAN_WAITING_STATUSES,
  compareRamadanSlots,
  formatRamadanDay,
  formatRamadanMoney,
  formatRamadanSlot,
  getRamadanQueue,
  isRamadanAdvancePaid,
  parseRamadanSlots,
  slotKey,
  type MainCalendarOccupation,
  type RamadanAdminData,
  type RamadanPeriod,
  type RamadanRequest,
  type RamadanRequestEdit,
  type RamadanRequestStatus,
  type RamadanReservation,
  type RamadanSlot,
  type RamadanSlotStatus,
} from "@/lib/ramadan";
import { RamadanCalendar } from "./RamadanCalendar";
import { RamadanRequestForm } from "./RamadanRequestForm";
import type { RamadanAdminState } from "./useRamadanAdmin";
import styles from "./ramadan.module.css";

type Filter = RamadanRequestStatus | "all";

const STATUS_LABELS: Record<RamadanRequestStatus, string> = {
  pending: "En attente",
  confirmed: "Confirmée",
  accepted: "Acceptée",
  rejected: "Refusée",
};
const STATUS_CLASSES: Record<RamadanRequestStatus, string> = {
  pending: styles.pending,
  confirmed: styles.available,
  accepted: styles.accepted,
  rejected: styles.booked,
};
const FILTERS: { value: Filter; label: string }[] = [
  { value: "pending", label: "En attente" },
  { value: "confirmed", label: "Confirmées" },
  { value: "accepted", label: "Acceptées" },
  { value: "rejected", label: "Refusées" },
  { value: "all", label: "Toutes" },
];

/** What occupies one period, in either calendar. */
interface PeriodState {
  status: RamadanSlotStatus;
  reservation?: RamadanReservation;
  mainBookings: MainCalendarOccupation[];
  /** Requests not accepted yet, in their order of arrival: the waiting list once the period is taken. */
  queue: RamadanRequest[];
}

function buildPeriodStates(data: RamadanAdminData) {
  const states = new Map<string, PeriodState>();
  const getState = (slot: RamadanSlot) => {
    const key = slotKey(slot);
    let state = states.get(key);
    if (!state) {
      state = { status: "pending", mainBookings: [], queue: [] };
      states.set(key, state);
    }
    return state;
  };

  data.requests.filter((request) => RAMADAN_WAITING_STATUSES.includes(request.status)).sort((a, b) => a.id - b.id).forEach((request) => {
    request.requestedSlots.forEach((slot) => getState(slot).queue.push(request));
  });
  data.mainBookings.forEach((booking) => {
    const state = getState(booking);
    state.mainBookings.push(booking);
    if (booking.confirmed) state.status = "booked";
  });
  data.reservations.forEach((reservation) => {
    const state = getState(reservation);
    state.reservation = reservation;
    state.status = "booked";
  });

  return states;
}

/** Who holds a period or, while it is free, who asks for it. */
function describePeriod(state: PeriodState | undefined, requests: RamadanRequest[]) {
  if (!state) return "Disponible";
  const { reservation, mainBookings } = state;
  if (reservation?.requestId) {
    const owner = requests.find((request) => request.id === reservation.requestId);
    return owner ? `Réservé — ${owner.dossierNum}, ${owner.organization}` : "Réservé";
  }
  if (reservation) return `Bloqué${reservation.label ? ` — ${reservation.label}` : ""}`;
  const confirmed = mainBookings.find((booking) => booking.confirmed);
  if (confirmed) return `Réservé dans le calendrier principal — ${confirmed.dossierNum}`;
  return `En attente — ${[...state.queue, ...mainBookings].map((item) => item.dossierNum).join(", ")}`;
}

/** Pending requests are handled date by date, the oldest first. */
function compareByDate(a: RamadanRequest, b: RamadanRequest) {
  const [first, second] = [a.requestedSlots[0], b.requestedSlots[0]];
  return (first && second ? compareRamadanSlots(first, second) : 0) || a.id - b.id;
}

function formatReceivedAt(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Tunis" }).format(new Date(value));
}

export function RamadanAdminPanel({ admin, actions }: { admin: RamadanAdminState; actions?: ReactNode }) {
  const { data, loadError } = admin;
  const [filter, setFilter] = useState<Filter>("pending");
  const states = useMemo(() => (data ? buildPeriodStates(data) : new Map<string, PeriodState>()), [data]);

  if (!data) {
    return (
      <section className={styles.panel}>
        {loadError
          ? <div className={`${styles.notice} ${styles.error}`} role="alert"><p>{loadError}</p></div>
          : <p className={styles.hint} role="status">Chargement des demandes...</p>}
      </section>
    );
  }

  const countByFilter = (value: Filter) =>
    value === "all" ? data.requests.length : data.requests.filter((request) => request.status === value).length;
  const requests = filter === "pending" ? [...data.requests].sort(compareByDate) : data.requests;

  return (
    <div className={styles.panels}>
      {loadError && (
        <div className={`${styles.notice} ${styles.error}`} role="alert" style={{ marginTop: 0 }}>
          <p>{loadError} Les informations affichées peuvent dater.</p>
        </div>
      )}

      <section className={styles.panel}>
        <div className={styles.adminbar}>
          <div>
            <h3>Dashboard Administration</h3>
            <p className={styles.hint}>Demandes reçues et état des dates / <span lang="ar">طلبات الحجز وحالة التواريخ</span></p>
          </div>
          {actions && <div className={styles.adminActions}>{actions}</div>}
        </div>

        <div className={`${styles.tabs} ${styles.filters}`} role="group" aria-label="Filtrer les demandes">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`${styles.tab} ${filter === value ? styles.tabActive : ""}`}
            >
              {label} ({countByFilter(value)})
            </button>
          ))}
        </div>

        {countByFilter(filter) === 0 && <p className={styles.hint}>Aucune demande pour le moment.</p>}
        {requests.map((request) => (
          <RequestCard
            key={request.id}
            request={request}
            listed={filter === "all" || request.status === filter}
            reservedSlots={data.reservations.filter((reservation) => reservation.requestId === request.id)}
            states={states}
            data={data}
            admin={admin}
            // Its next step is there: show it in its new list.
            onMoved={(status) => setFilter((current) => (current === "all" ? current : status))}
          />
        ))}
      </section>

      <PeriodManager states={states} requests={data.requests} admin={admin} />
    </div>
  );
}

function RequestCard({
  request,
  listed,
  reservedSlots,
  states,
  data,
  admin,
  onMoved,
}: {
  request: RamadanRequest;
  /** Part of the list on screen. A sheet being filled in stays visible in every list. */
  listed: boolean;
  reservedSlots: RamadanReservation[];
  states: Map<string, PeriodState>;
  data: RamadanAdminData;
  admin: RamadanAdminState;
  onMoved: (status: RamadanRequestStatus) => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [contractOpen, setContractOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState("");
  const isPending = request.status === "pending";
  const isAccepted = request.status === "accepted";
  const isPaid = isRamadanAdvancePaid(request.status);
  const isTakenElsewhere = (slot: RamadanSlot) => {
    const state = states.get(slotKey(slot));
    return state?.status === "booked" && state.reservation?.requestId !== request.id;
  };

  const isWaiting = RAMADAN_WAITING_STATUSES.includes(request.status);

  // Only an accepted request holds its dates.
  const slots = isAccepted ? parseRamadanSlots(reservedSlots) : request.requestedSlots;
  const takenSlots = isAccepted ? [] : slots.filter(isTakenElsewhere);
  const allTaken = takenSlots.length > 0 && takenSlots.length === slots.length;
  const waitingList = isAccepted ? getRamadanQueue(data.requests, slots) : [];
  const freeSlots = isWaiting ? slots.filter((slot) => !isTakenElsewhere(slot)) : [];
  const paidRivals = getRamadanQueue(data.requests, freeSlots).filter((item) => item.status === "confirmed" && item.id !== request.id);
  const mainRequests = freeSlots.flatMap((slot) =>
    (states.get(slotKey(slot))?.mainBookings ?? []).map((booking) => `${booking.dossierNum} (${formatRamadanSlot(slot)})`));

  const openSheet = () => { setError(""); setEditing(true); };

  const accept = async () => {
    const actionError = await admin.run(() => updateRamadanRequestStatusAction(request.id, "accepted"));
    setError(actionError);
    if (actionError) return;
    toast.success(`Réservation ${request.dossierNum} acceptée. Ses dates sont prises dans les deux calendriers.`);
    onMoved("accepted");
  };

  const changeStatus = async (status: "pending" | "confirmed" | "rejected") => {
    const question = {
      pending: "Remettre cette demande en attente ?",
      confirmed: "Remettre cette réservation dans les confirmées ?",
      rejected: "Refuser cette demande ?",
    }[status];
    const consequences = [
      reservedSlots.length > 0 && "Ses dates ne seront plus réservées.",
      request.advancePayment > 0 && "Le prix et l'avance saisis sont conservés.",
    ].filter(Boolean).join(" ");
    if (!window.confirm(`${request.dossierNum} — ${request.organization}\n${question} ${consequences}`.trim())) return;
    setError(await admin.run(() => updateRamadanRequestStatusAction(request.id, status)));
  };

  const deleteRequest = async () => {
    const actionError = await admin.run(() => deleteRamadanRequestAction(request.id));
    setError(actionError);
    setConfirmingDelete(false);
  };

  const save = async (sheet: RamadanRequestEdit, status: "pending" | "confirmed", openedAt: string) => {
    const actionError = await admin.run(() => saveRamadanRequestAction(request.id, sheet, status, openedAt));
    if (actionError) return actionError;
    setEditing(false);
    toast.success(
      status === "pending" || isPaid
        ? `Fiche ${request.dossierNum} enregistrée.`
        : `Réservation ${request.dossierNum} confirmée. Acceptez-la pour réserver ses dates.`,
    );
    if (status === "confirmed" && !isPaid) onMoved("confirmed");
    return "";
  };

  const downloadQuote = async () => {
    setDownloading(true);
    setError("");
    try {
      await downloadPdf(`/api/admin/ramadan/${request.id}/devis`, `Devis_Ramadan_2027_${request.dossierNum}_${request.organization.replace(/\s+/g, "_")}.pdf`);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Impossible de générer le devis PDF.");
    }
    setDownloading(false);
  };

  const details: [string, ReactNode][] = [
    ["Téléphone", <a key="phone" href={`tel:${request.phone.replace(/[^+\d]/g, "")}`}>{request.phone}</a>],
    ["E-mail", request.email && <a key="email" href={`mailto:${request.email}`}>{request.email}</a>],
    ["Page", /^https?:\/\//i.test(request.social)
      ? <a key="social" href={request.social} target="_blank" rel="noopener noreferrer">{request.social}</a>
      : request.social],
    ["Type d'organisme", request.organizationType],
    ["Événement", request.eventType],
    ["Horaire souhaité", request.preferredTime],
    ["Spectateurs", request.audience],
    ["Durée et besoins techniques", request.technicalNeeds],
    ["Notes privées", request.privateNotes],
  ];

  return (
    <article className={styles.request} hidden={!listed && !editing}>
      <div className={styles.requestHead}>
        <div>
          <strong>{request.organization} — {request.person}</strong>
          <p className={styles.hint} style={{ marginTop: 2 }}>{request.dossierNum} · reçue le {formatReceivedAt(request.createdAt)}</p>
        </div>
        <span className={`${styles.badge} ${STATUS_CLASSES[request.status]}`}>{STATUS_LABELS[request.status]}</span>
      </div>

      <dl className={styles.details}>
        {details.filter(([, value]) => value).map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>

      <ul className={styles.slots} aria-label={isAccepted ? "Créneaux réservés" : "Créneaux demandés"}>
        {slots.map((slot) => {
          const taken = isTakenElsewhere(slot);
          const rank = (states.get(slotKey(slot))?.queue.indexOf(request) ?? -1) + 1;
          return (
            <li key={slotKey(slot)} className={isAccepted || taken ? styles.booked : styles.pending}>
              {formatRamadanSlot(slot)}{" "}
              {rank > 0 ? <strong>{taken ? "Attente" : "Priorité"} n°{rank}</strong> : taken && "(déjà réservé)"}
            </li>
          );
        })}
      </ul>

      {isWaiting && takenSlots.length > 0 && (
        <div className={`${styles.notice} ${styles.waiting}`}>
          <p><strong>Liste d&apos;attente / قائمة الانتظار</strong></p>
          {takenSlots.map((slot) => (
            <p key={slotKey(slot)}>{formatRamadanSlot(slot)} : {describePeriod(states.get(slotKey(slot)), data.requests)}.</p>
          ))}
          <p>
            {isPaid
              ? "Cette réservation ne peut pas être acceptée tant que ce créneau est pris. Attendez qu'il se libère, ou changez la date avec « Modifier »."
              : allTaken
                ? "Cette demande reste conservée. Si cette réservation est annulée, le bouton « Confirmer » sera de nouveau disponible."
                : "Les autres dates peuvent être confirmées. Pour garder aussi celle-ci, attendez qu'elle se libère."}
          </p>
        </div>
      )}
      {paidRivals.length > 0 && (
        <div className={`${styles.notice} ${styles.waiting}`}>
          <p><strong>Avance déjà reçue d&apos;un autre client pour ces dates</strong> — {paidRivals.map((item) => `${item.organization} · ${item.dossierNum}`).join(", ")}</p>
        </div>
      )}
      {mainRequests.length > 0 && (
        <p className={styles.hint}>Aussi demandé dans le calendrier principal : {mainRequests.join(", ")}.</p>
      )}
      {waitingList.length > 0 && (
        <div className={`${styles.notice} ${styles.waiting}`}>
          <p>
            <strong>{waitingList.length} demande{waitingList.length > 1 ? "s" : ""} en liste d&apos;attente</strong>
            {" "}— Prochaine : {waitingList[0].organization} · {waitingList[0].dossierNum}
          </p>
        </div>
      )}

      {(isPaid || request.totalPrice > 0) && (
        <p className={styles.payment}>
          <span>Prix <strong>{formatRamadanMoney(request.totalPrice)}</strong></span>
          <span>Payé <strong>{formatRamadanMoney(request.advancePayment)}</strong></span>
          <span>Reste <strong>{formatRamadanMoney(request.remainingAmount)}</strong></span>
          {isPaid && request.advancePayment <= 0 && <em>Avance à compléter</em>}
        </p>
      )}

      {editing ? (
        <RamadanRequestForm
          request={request}
          initialSlots={slots}
          isTakenElsewhere={isTakenElsewhere}
          busy={admin.busy}
          onSave={save}
          onCancel={() => setEditing(false)}
        />
      ) : confirmingDelete ? (
        <div className={`${styles.notice} ${styles.error}`} role="alertdialog" aria-label="Confirmer la suppression">
          <p><strong>Supprimer la demande {request.dossierNum} ?</strong></p>
          <p>Elle disparaîtra de l&apos;administration. Vous ne pourrez plus la consulter ni la remettre en attente.</p>
          <div className={styles.actions}>
            <button type="button" className={styles.danger} disabled={admin.busy} onClick={deleteRequest}>
              {admin.busy ? "Suppression..." : "Oui, supprimer"}
            </button>
            <button type="button" className={styles.tab} disabled={admin.busy} autoFocus onClick={() => setConfirmingDelete(false)}>Annuler</button>
          </div>
        </div>
      ) : (
        <div className={styles.actions}>
          {!isPaid && (
            <button type="button" className={styles.accept} disabled={admin.busy || allTaken} onClick={openSheet}>Confirmer</button>
          )}
          {request.status === "confirmed" && (
            <button type="button" className={styles.accept} disabled={admin.busy || takenSlots.length > 0} onClick={accept}>Accepter / réserver</button>
          )}
          {(isPaid || (isPending && allTaken)) && (
            <button type="button" className={styles.tab} disabled={admin.busy} onClick={openSheet}>Modifier</button>
          )}
          {request.status !== "rejected" && request.totalPrice > 0 && (
            <button type="button" className={styles.tab} disabled={downloading} onClick={downloadQuote}>
              {downloading ? "Génération..." : "Devis PDF"}
            </button>
          )}
          {isPaid && (
            <button type="button" className={styles.tab} onClick={() => setContractOpen(true)}>Contrat</button>
          )}
          {request.status !== "rejected" && (
            <button type="button" className={styles.reject} disabled={admin.busy} onClick={() => changeStatus("rejected")}>Refuser</button>
          )}
          {isAccepted && request.advancePayment > 0 && (
            <button type="button" className={styles.secondary} disabled={admin.busy} onClick={() => changeStatus("confirmed")}>Remettre en confirmée</button>
          )}
          {!isPending && (
            <button type="button" className={styles.secondary} disabled={admin.busy} onClick={() => changeStatus("pending")}>Remettre en attente</button>
          )}
          {request.status === "rejected" && (
            <button type="button" className={styles.reject} disabled={admin.busy} onClick={() => { setError(""); setConfirmingDelete(true); }}>Supprimer</button>
          )}
        </div>
      )}

      {error && <div className={`${styles.notice} ${styles.error}`} role="alert"><p>{error}</p></div>}
      {request.adminNotes && (
        <details className={styles.history}>
          <summary>Historique</summary>
          <p>{request.adminNotes.replace(/\[(\d{4}-[^\]]+Z)\]/g, (_match, date: string) => `${formatReceivedAt(date)} :`)}</p>
        </details>
      )}

      {/* Outside this section, whose styles must not reach the window. */}
      {contractOpen && createPortal(
        <ContractModal source={ramadanContractSource(request, slots, data.ownerPhone)} onClose={() => setContractOpen(false)} />,
        document.body,
      )}
    </article>
  );
}

function PeriodManager({
  states,
  requests,
  admin,
}: {
  states: Map<string, PeriodState>;
  requests: RamadanRequest[];
  admin: RamadanAdminState;
}) {
  const [day, setDay] = useState(RAMADAN_DAYS[0]);
  const [periods, setPeriods] = useState<RamadanPeriod[]>([]);
  const [error, setError] = useState("");
  const getState = (slot: RamadanSlot) => states.get(slotKey(slot));
  const getStatus = (slot: RamadanSlot) => getState(slot)?.status ?? "available";
  const freePeriods = periods.filter((period) => getStatus({ day, period }) !== "booked");

  const block = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const label = String(new FormData(form).get("label") || "");
    const actionError = await admin.run(() => blockRamadanPeriodsAction(day, freePeriods, label));
    setError(actionError);
    if (actionError) return;
    setPeriods([]);
    form.reset();
  };

  const unblock = async (reservation: RamadanReservation) => {
    if (!window.confirm(`Libérer ${formatRamadanSlot(reservation)} ?`)) return;
    setError(await admin.run(() => unblockRamadanPeriodAction(reservation.id)));
  };

  return (
    <div className={styles.layout}>
      <section className={styles.panel}>
        <h3>Calendrier / الرزنامة</h3>
        <RamadanCalendar
          getStatus={getStatus}
          selectedDays={[day]}
          onDayClick={(nextDay) => { setDay(nextDay); setPeriods([]); setError(""); }}
          allowAllDays
        />
        <p className={styles.hint}>Les points indiquent : matin, après-midi, fin d&apos;après-midi, soirée. Les réservations du calendrier principal sont incluses.</p>
      </section>

      <section className={styles.panel}>
        <h3>Périodes du {formatRamadanDay(day)} / الفترات</h3>
        <form onSubmit={block}>
          <ul className={styles.periodRows}>
            {RAMADAN_PERIODS.map((period) => {
              const state = getState({ day, period });
              const status = state?.status ?? "available";
              const manualBlock = state?.reservation && !state.reservation.requestId ? state.reservation : null;
              return (
                <li key={period} className={`${styles.periodRow} ${styles[status]}`}>
                  <span>
                    <strong>{RAMADAN_PERIOD_LABELS[period].fr} / {RAMADAN_PERIOD_LABELS[period].ar}</strong>
                    {/* An Arabic name must not move the number that follows it. */}
                    <bdi>{describePeriod(state, requests)}</bdi>
                    {state?.status === "booked" && state.queue.length > 0 && ` · ${state.queue.length} en liste d'attente`}
                  </span>
                  {manualBlock && (
                    <button type="button" className={styles.secondary} disabled={admin.busy} onClick={() => unblock(manualBlock)}>Libérer</button>
                  )}
                  {status !== "booked" && (
                    <label className={styles.period} style={{ background: "#fff" }}>
                      <input
                        type="checkbox"
                        checked={periods.includes(period)}
                        onChange={() => setPeriods((current) => (
                          current.includes(period) ? current.filter((item) => item !== period) : [...current, period]
                        ))}
                      />
                      Bloquer
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          <label className={styles.label} htmlFor="ramadan-block-label">Motif (facultatif) / السبب (اختياري)</label>
          <input id="ramadan-block-label" name="label" maxLength={120} placeholder="Ex. Travaux, réservation par téléphone..." />
          <button type="submit" className={styles.primary} disabled={admin.busy || freePeriods.length === 0}>
            {admin.busy ? "Enregistrement..." : "Bloquer les périodes cochées"}
          </button>
        </form>
        {error && <div className={`${styles.notice} ${styles.error}`} role="alert"><p>{error}</p></div>}
      </section>
    </div>
  );
}
