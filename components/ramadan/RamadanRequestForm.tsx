"use client";

import { useRef, useState } from "react";
import {
  RAMADAN_DAYS,
  RAMADAN_EVENT_TYPES,
  RAMADAN_PERIODS,
  RAMADAN_PERIOD_LABELS,
  formatRamadanDay,
  formatRamadanMoney,
  formatRamadanSlot,
  getRamadanRemainingAmount,
  isRamadanAdvancePaid,
  parseRamadanSlots,
  slotKey,
  validateRamadanEdit,
  type RamadanPeriod,
  type RamadanRequest,
  type RamadanRequestEdit,
  type RamadanSlot,
} from "@/lib/ramadan";
import styles from "./ramadan.module.css";

type SavedStatus = "pending" | "confirmed";
type TextField = "person" | "organization" | "phone" | "email";

const CONTACT_FIELDS: { key: TextField; label: string; type?: string; maxLength: number }[] = [
  { key: "organization", label: "Club / société / اسم النادي أو الشركة *", maxLength: 120 },
  { key: "person", label: "Nom et prénom / الاسم واللقب *", maxLength: 100 },
  { key: "phone", label: "Téléphone / رقم الهاتف *", type: "tel", maxLength: 24 },
  { key: "email", label: "E-mail / البريد الإلكتروني", type: "email", maxLength: 160 },
];

/** An amount of zero is shown empty: the manager can type without erasing anything. */
const toAmountInput = (amount: number) => (amount > 0 ? String(amount) : "");

/** The manager's sheet: dates, client and payment of one request. */
export function RamadanRequestForm({
  request,
  initialSlots,
  isTakenElsewhere,
  busy,
  onSave,
  onCancel,
}: {
  request: RamadanRequest;
  initialSlots: RamadanSlot[];
  isTakenElsewhere: (slot: RamadanSlot) => boolean;
  busy: boolean;
  /** Returns the error to display, empty when the sheet is saved. */
  onSave: (data: RamadanRequestEdit, status: SavedStatus, openedAt: string) => Promise<string>;
  onCancel: () => void;
}) {
  const [slots, setSlots] = useState(initialSlots);
  const [fields, setFields] = useState({
    person: request.person,
    organization: request.organization,
    phone: request.phone,
    email: request.email,
    eventType: request.eventType,
    technicalNeeds: request.technicalNeeds,
    privateNotes: request.privateNotes,
  });
  const [price, setPrice] = useState(toAmountInput(request.totalPrice));
  const [advance, setAdvance] = useState(toAmountInput(request.advancePayment));
  const [error, setError] = useState("");
  // The list refreshes behind the sheet: the server compares with what the sheet was filled from.
  const [openedAt] = useState(request.updatedAt);
  const advanceRef = useRef<HTMLInputElement>(null);

  const id = (name: string) => `ramadan-${request.id}-${name}`;
  const payment = { totalPrice: Number(price) || 0, advancePayment: Number(advance) || 0 };
  const isConfirmed = isRamadanAdvancePaid(request.status);

  const setField = (key: keyof typeof fields, value: string) => setFields((current) => ({ ...current, [key]: value }));

  const save = async (status: SavedStatus) => {
    const validation = validateRamadanEdit({ ...fields, ...payment, slots }, status === "confirmed");
    if (validation.valid) {
      setError(await onSave(validation.data, status, openedAt));
      return;
    }
    setError(validation.error);
    if (status === "confirmed" && payment.advancePayment <= 0) advanceRef.current?.focus();
  };

  return (
    <div className={styles.picker} role="group" aria-label={`Fiche de ${request.dossierNum}`}>
      <SlotPicker request={request} slots={slots} onChange={setSlots} isTakenElsewhere={isTakenElsewhere} />

      <h4>Client et événement / الحريف والعرض</h4>
      <div className={styles.fields}>
        {CONTACT_FIELDS.map(({ key, label, type = "text", maxLength }) => (
          <div key={key}>
            <label className={styles.label} htmlFor={id(key)}>{label}</label>
            <input id={id(key)} type={type} maxLength={maxLength} value={fields[key]} onChange={(event) => setField(key, event.target.value)} />
          </div>
        ))}
        <div className={styles.wide}>
          <label className={styles.label} htmlFor={id("eventType")}>Type d&apos;événement / نوع العرض *</label>
          <select id={id("eventType")} value={fields.eventType} onChange={(event) => setField("eventType", event.target.value)}>
            {RAMADAN_EVENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </div>
        <div className={styles.wide}>
          <label className={styles.label} htmlFor={id("technicalNeeds")}>Durée et besoins techniques (visibles sur le devis) / المدة والاحتياجات التقنية (تظهر في عرض الأسعار)</label>
          <textarea id={id("technicalNeeds")} maxLength={1000} value={fields.technicalNeeds} onChange={(event) => setField("technicalNeeds", event.target.value)} />
        </div>
      </div>

      <h4>Paiement / الدفع</h4>
      <div className={styles.paymentFields}>
        <div>
          <label className={styles.label} htmlFor={id("totalPrice")}>Prix total convenu (TND) / المبلغ الإجمالي (د.ت) *</label>
          <input id={id("totalPrice")} type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={price} onChange={(event) => setPrice(event.target.value)} />
        </div>
        <div>
          <label className={styles.label} htmlFor={id("advancePayment")}>Avance payée (TND) / العربون المدفوع (د.ت) *</label>
          <input ref={advanceRef} id={id("advancePayment")} type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={advance} onChange={(event) => setAdvance(event.target.value)} />
        </div>
        <p className={styles.remaining}>
          <span>Reste à payer / المتبقي</span>
          <output>{formatRamadanMoney(getRamadanRemainingAmount(payment))}</output>
        </p>
      </div>
      {!isConfirmed && <p className={styles.hint}>Après la confirmation, les dates restent en attente (jaune). Elles sont réservées (rouge) quand vous acceptez la réservation. / بعد التأكيد تبقى التواريخ في الانتظار (أصفر)، وتُحجز (أحمر) عند قبول الحجز.</p>}

      <label className={styles.label} htmlFor={id("privateNotes")}>Notes privées (visibles uniquement par vous) / ملاحظات خاصة (لا يراها غيركم)</label>
      <textarea id={id("privateNotes")} maxLength={5000} placeholder="Ex. numéro du reçu de l'avance / مثال: رقم وصل العربون" value={fields.privateNotes} onChange={(event) => setField("privateNotes", event.target.value)} />

      {error && <div className={`${styles.notice} ${styles.error}`} role="alert"><p>{error}</p></div>}
      <div className={styles.actions}>
        <button type="button" className={styles.accept} disabled={busy} onClick={() => save("confirmed")}>
          {busy ? "Enregistrement... / جاري الحفظ" : isConfirmed ? "Enregistrer / حفظ" : "Confirmer la réservation / تأكيد الحجز"}
        </button>
        {request.status === "pending" && (
          <button type="button" className={styles.tab} disabled={busy} onClick={() => save("pending")}>Enregistrer sans confirmer / حفظ دون تأكيد</button>
        )}
        <button type="button" className={styles.secondary} disabled={busy} onClick={onCancel}>Annuler / إلغاء</button>
      </div>
    </div>
  );
}

function SlotPicker({
  request,
  slots,
  onChange,
  isTakenElsewhere,
}: {
  request: RamadanRequest;
  slots: RamadanSlot[];
  onChange: (slots: RamadanSlot[]) => void;
  isTakenElsewhere: (slot: RamadanSlot) => boolean;
}) {
  const [listedSlots, setListedSlots] = useState(() => parseRamadanSlots([...request.requestedSlots, ...slots]));
  const [newDay, setNewDay] = useState(request.requestedSlots[0]?.day ?? RAMADAN_DAYS[0]);
  const [newPeriod, setNewPeriod] = useState<RamadanPeriod>("soiree");
  const pickedKeys = new Set(slots.map(slotKey));
  const newSlot = { day: newDay, period: newPeriod };
  const newSlotTaken = isTakenElsewhere(newSlot);

  const toggle = (slot: RamadanSlot) => onChange(
    pickedKeys.has(slotKey(slot))
      ? slots.filter((item) => slotKey(item) !== slotKey(slot))
      : [...slots, slot],
  );

  return (
    <>
      <h4>Dates et périodes / التواريخ والفترات</h4>
      <div className={styles.periods} role="group" aria-label="Créneaux à réserver">
        {listedSlots.map((slot) => {
          const taken = isTakenElsewhere(slot);
          return (
            <label key={slotKey(slot)} className={styles.period}>
              {/* A taken period can stay ticked: the request keeps its place in the waiting list. */}
              <input type="checkbox" checked={pickedKeys.has(slotKey(slot))} onChange={() => toggle(slot)} />
              <span>{formatRamadanSlot(slot)} / {RAMADAN_PERIOD_LABELS[slot.period].ar}</span>
              {taken && <em>Réservé / محجوز</em>}
            </label>
          );
        })}
      </div>
      <div className={styles.pickerAdd}>
        <select aria-label="Autre date" value={newDay} onChange={(event) => setNewDay(event.target.value)}>
          {RAMADAN_DAYS.map((day) => <option key={day} value={day}>{formatRamadanDay(day)}</option>)}
        </select>
        <select aria-label="Autre période" value={newPeriod} onChange={(event) => setNewPeriod(event.target.value as RamadanPeriod)}>
          {RAMADAN_PERIODS.map((period) => <option key={period} value={period}>{RAMADAN_PERIOD_LABELS[period].fr} / {RAMADAN_PERIOD_LABELS[period].ar}</option>)}
        </select>
        <button
          type="button"
          className={styles.tab}
          disabled={newSlotTaken || pickedKeys.has(slotKey(newSlot))}
          onClick={() => { setListedSlots(parseRamadanSlots([...listedSlots, newSlot])); onChange([...slots, newSlot]); }}
        >
          {newSlotTaken ? "Déjà réservé / محجوز" : "Ajouter / إضافة"}
        </button>
      </div>
    </>
  );
}
