"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  acceptRamadanRequestAction,
  blockRamadanPeriodsAction,
  deleteRamadanRequestAction,
  unblockRamadanPeriodAction,
  updateRamadanRequestStatusAction,
} from "@/app/actions/ramadan";
import {
  RAMADAN_DAYS,
  RAMADAN_PERIODS,
  RAMADAN_PERIOD_LABELS,
  formatRamadanDay,
  formatRamadanSlot,
  parseRamadanSlots,
  slotKey,
  type MainCalendarOccupation,
  type RamadanAdminData,
  type RamadanPeriod,
  type RamadanRequest,
  type RamadanRequestStatus,
  type RamadanReservation,
  type RamadanSlot,
  type RamadanSlotStatus,
} from "@/lib/ramadan";
import { RamadanCalendar } from "./RamadanCalendar";
import type { RamadanAdminState } from "./useRamadanAdmin";
import styles from "./ramadan.module.css";

type Filter = RamadanRequestStatus | "all";

const STATUS_LABELS: Record<RamadanRequestStatus, string> = {
  pending: "En attente",
  accepted: "Acceptée",
  rejected: "Refusée",
};
const STATUS_CLASSES: Record<RamadanRequestStatus, string> = {
  pending: styles.pending,
  accepted: styles.available,
  rejected: styles.booked,
};
const FILTERS: { value: Filter; label: string }[] = [
  { value: "pending", label: "En attente" },
  { value: "accepted", label: "Acceptées" },
  { value: "rejected", label: "Refusées" },
  { value: "all", label: "Toutes" },
];

/** What occupies one period, in either calendar. */
interface PeriodState {
  status: RamadanSlotStatus;
  reservation?: RamadanReservation;
  mainBookings: MainCalendarOccupation[];
  requests: RamadanRequest[];
}

function buildPeriodStates(data: RamadanAdminData) {
  const states = new Map<string, PeriodState>();
  const getState = (slot: RamadanSlot) => {
    const key = slotKey(slot);
    let state = states.get(key);
    if (!state) {
      state = { status: "pending", mainBookings: [], requests: [] };
      states.set(key, state);
    }
    return state;
  };

  data.requests.filter((request) => request.status === "pending").forEach((request) => {
    request.requestedSlots.forEach((slot) => getState(slot).requests.push(request));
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
  const visibleRequests = data.requests.filter((request) => filter === "all" || request.status === filter);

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

        {visibleRequests.length === 0 && <p className={styles.hint}>Aucune demande pour le moment.</p>}
        {visibleRequests.map((request) => (
          <RequestCard
            key={request.id}
            request={request}
            reservedSlots={data.reservations.filter((reservation) => reservation.requestId === request.id)}
            states={states}
            admin={admin}
          />
        ))}
      </section>

      <PeriodManager states={states} requests={data.requests} admin={admin} />
    </div>
  );
}

function RequestCard({
  request,
  reservedSlots,
  states,
  admin,
}: {
  request: RamadanRequest;
  reservedSlots: RamadanReservation[];
  states: Map<string, PeriodState>;
  admin: RamadanAdminState;
}) {
  const [pickedSlots, setPickedSlots] = useState<RamadanSlot[] | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState("");
  const isAccepted = request.status === "accepted";
  const isTakenElsewhere = (slot: RamadanSlot) => {
    const state = states.get(slotKey(slot));
    return state?.status === "booked" && state.reservation?.requestId !== request.id;
  };

  const openPicker = () => {
    setError("");
    setPickedSlots(
      isAccepted
        ? parseRamadanSlots(reservedSlots)
        : request.requestedSlots.filter((slot) => !isTakenElsewhere(slot)),
    );
  };

  const changeStatus = async (status: "pending" | "rejected") => {
    const consequence = reservedSlots.length > 0 ? " Ses dates réservées redeviendront disponibles." : "";
    const question = status === "rejected" ? "Refuser cette demande ?" : "Remettre cette demande en attente ?";
    if (!window.confirm(`${request.dossierNum} — ${request.organization}\n${question}${consequence}`)) return;
    setPickedSlots(null);
    setError(await admin.run(() => updateRamadanRequestStatusAction(request.id, status)));
  };

  const deleteRequest = async () => {
    const actionError = await admin.run(() => deleteRamadanRequestAction(request.id));
    setError(actionError);
    setConfirmingDelete(false);
  };

  const confirmSlots = async () => {
    if (!pickedSlots) return;
    const actionError = await admin.run(() => acceptRamadanRequestAction(request.id, pickedSlots));
    setError(actionError);
    if (!actionError) setPickedSlots(null);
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
  ];

  return (
    <article className={styles.request}>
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
        {(isAccepted ? parseRamadanSlots(reservedSlots) : request.requestedSlots).map((slot) => {
          const taken = isTakenElsewhere(slot);
          return (
            <li key={slotKey(slot)} className={isAccepted ? styles.available : taken ? styles.booked : styles.pending}>
              {formatRamadanSlot(slot)}{taken ? " (déjà réservé)" : ""}
            </li>
          );
        })}
      </ul>

      {pickedSlots ? (
        <SlotPicker
          request={request}
          pickedSlots={pickedSlots}
          onChange={setPickedSlots}
          isTakenElsewhere={isTakenElsewhere}
          busy={admin.busy}
          onConfirm={confirmSlots}
          onCancel={() => { setPickedSlots(null); setError(""); }}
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
          <button type="button" className={styles.accept} disabled={admin.busy} onClick={openPicker}>
            {isAccepted ? "Modifier les dates" : "Accepter / réserver"}
          </button>
          {request.status !== "rejected" && (
            <button type="button" className={styles.reject} disabled={admin.busy} onClick={() => changeStatus("rejected")}>Refuser</button>
          )}
          {request.status !== "pending" && (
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
    </article>
  );
}

function SlotPicker({
  request,
  pickedSlots,
  onChange,
  isTakenElsewhere,
  busy,
  onConfirm,
  onCancel,
}: {
  request: RamadanRequest;
  pickedSlots: RamadanSlot[];
  onChange: (slots: RamadanSlot[]) => void;
  isTakenElsewhere: (slot: RamadanSlot) => boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [addedSlots, setAddedSlots] = useState<RamadanSlot[]>(pickedSlots);
  const [newDay, setNewDay] = useState(request.requestedSlots[0]?.day ?? RAMADAN_DAYS[0]);
  const [newPeriod, setNewPeriod] = useState<RamadanPeriod>("soiree");
  const pickedKeys = new Set(pickedSlots.map(slotKey));
  const newSlot = { day: newDay, period: newPeriod };
  const newSlotTaken = isTakenElsewhere(newSlot);

  const toggle = (slot: RamadanSlot) => onChange(
    pickedKeys.has(slotKey(slot))
      ? pickedSlots.filter((item) => slotKey(item) !== slotKey(slot))
      : [...pickedSlots, slot],
  );

  return (
    <div className={styles.picker}>
      <h4>Créneaux à réserver pour {request.organization}</h4>
      <div className={styles.periods} role="group" aria-label="Créneaux à réserver">
        {parseRamadanSlots([...request.requestedSlots, ...addedSlots]).map((slot) => {
          const taken = isTakenElsewhere(slot);
          return (
            <label key={slotKey(slot)} className={`${styles.period} ${taken ? styles.periodDisabled : ""}`}>
              <input
                type="checkbox"
                checked={pickedKeys.has(slotKey(slot))}
                disabled={taken && !pickedKeys.has(slotKey(slot))}
                onChange={() => toggle(slot)}
              />
              <span>{formatRamadanSlot(slot)}</span>
              {taken && <em>Réservé</em>}
            </label>
          );
        })}
      </div>
      <div className={styles.pickerAdd}>
        <select aria-label="Autre date" value={newDay} onChange={(event) => setNewDay(event.target.value)}>
          {RAMADAN_DAYS.map((day) => <option key={day} value={day}>{formatRamadanDay(day)}</option>)}
        </select>
        <select aria-label="Autre période" value={newPeriod} onChange={(event) => setNewPeriod(event.target.value as RamadanPeriod)}>
          {RAMADAN_PERIODS.map((period) => <option key={period} value={period}>{RAMADAN_PERIOD_LABELS[period].fr}</option>)}
        </select>
        <button
          type="button"
          className={styles.tab}
          disabled={newSlotTaken || pickedKeys.has(slotKey(newSlot))}
          onClick={() => { setAddedSlots([...addedSlots, newSlot]); onChange([...pickedSlots, newSlot]); }}
        >
          {newSlotTaken ? "Déjà réservé" : "Ajouter"}
        </button>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.accept} disabled={busy || pickedSlots.length === 0} onClick={onConfirm}>
          {busy ? "Enregistrement..." : `Confirmer la réservation (${pickedSlots.length})`}
        </button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onCancel}>Annuler</button>
      </div>
    </div>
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

  const describe = (state?: PeriodState) => {
    if (!state) return "Disponible";
    const { reservation, mainBookings } = state;
    if (reservation?.requestId) {
      const owner = requests.find((request) => request.id === reservation.requestId);
      return owner ? `Réservé — ${owner.dossierNum}, ${owner.organization}` : "Réservé";
    }
    if (reservation) return `Bloqué${reservation.label ? ` — ${reservation.label}` : ""}`;
    const confirmed = mainBookings.find((booking) => booking.confirmed);
    if (confirmed) return `Réservé dans le calendrier principal — ${confirmed.dossierNum}`;
    return `En attente — ${[...state.requests, ...mainBookings].map((item) => item.dossierNum).join(", ")}`;
  };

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
                    {describe(state)}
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
