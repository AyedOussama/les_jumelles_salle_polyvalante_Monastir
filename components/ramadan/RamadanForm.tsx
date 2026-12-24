"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createRamadanRequestAction, getRamadanAvailabilityAction } from "@/app/actions/ramadan";
import {
  RAMADAN_EVENT_TYPES,
  RAMADAN_ORGANIZATION_TYPES,
  RAMADAN_PERIODS,
  RAMADAN_PERIOD_LABELS,
  formatRamadanDay,
  slotKey,
  type RamadanAvailability,
  type RamadanPeriod,
  type RamadanSlot,
} from "@/lib/ramadan";
import { RamadanCalendar } from "./RamadanCalendar";
import styles from "./ramadan.module.css";

const REFRESH_INTERVAL_MS = 60_000;
const NETWORK_ERROR = "Connexion impossible. Rechargez la page et réessayez. / تعذر الاتصال، يرجى إعادة تحميل الصفحة.";

type LoadState = "loading" | "ready" | "error";

export function RamadanForm() {
  const [availability, setAvailability] = useState<RamadanAvailability[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [days, setDays] = useState<string[]>([]);
  const [periods, setPeriods] = useState<RamadanPeriod[]>([]);
  const [error, setError] = useState("");
  const [dossierNum, setDossierNum] = useState("");
  const [sending, setSending] = useState(false);
  const feedbackRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await getRamadanAvailabilityAction();
      if (result.success) setAvailability(result.availability);
      // A failed refresh keeps the last known calendar; only a failed first load blocks the page.
      setLoadState((current) => (result.success ? "ready" : current === "ready" ? "ready" : "error"));
    } catch (refreshError) {
      console.error("Failed to load the Ramadan calendar:", refreshError);
      setLoadState((current) => (current === "ready" ? "ready" : "error"));
    }
  }, []);

  useEffect(() => {
    const load = async () => { await refresh(); };
    void load();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [refresh]);

  useEffect(() => {
    if (error || dossierNum) feedbackRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error, dossierNum]);

  const statuses = useMemo(
    () => new Map(availability.map((item) => [slotKey(item), item.status])),
    [availability],
  );
  const getStatus = (slot: RamadanSlot) => statuses.get(slotKey(slot)) ?? "available";

  const sortedDays = [...days].sort();
  const slots = sortedDays.flatMap((day) => periods.map((period) => ({ day, period })));
  const freeSlots = slots.filter((slot) => getStatus(slot) !== "booked");
  const excludedSlots = slots.filter((slot) => getStatus(slot) === "booked");
  const emptyDays = periods.length > 0
    ? sortedDays.filter((day) => !freeSlots.some((slot) => slot.day === day))
    : [];

  const toggleDay = (day: string) => {
    setError("");
    setDossierNum("");
    setDays((current) => (current.includes(day) ? current.filter((item) => item !== day) : [...current, day]));
  };

  const togglePeriod = (period: RamadanPeriod) => {
    setError("");
    setPeriods((current) => (
      current.includes(period)
        ? current.filter((item) => item !== period)
        : RAMADAN_PERIODS.filter((item) => item === period || current.includes(item))
    ));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    setDossierNum("");

    if (days.length === 0) {
      setError("Veuillez sélectionner au moins une date / الرجاء اختيار تاريخ واحد على الأقل");
      return;
    }
    if (periods.length === 0) {
      setError("Choisissez au moins une période / اختاروا فترة واحدة على الأقل");
      return;
    }
    if (emptyDays.length > 0) {
      const list = emptyDays.map(formatRamadanDay).join(", ");
      setError(`Aucune des périodes choisies n'est libre le ${list}. Retirez cette date ou changez de période. / الفترات المختارة محجوزة في هذا التاريخ.`);
      return;
    }

    const fields = Object.fromEntries(new FormData(form).entries());
    setError("");
    setSending(true);
    try {
      const result = await createRamadanRequestAction({
        ...fields,
        audience: fields.audience ? Number(fields.audience) : null,
        slots: freeSlots,
      });
      if (result.success) {
        setDossierNum(result.dossierNum);
        setDays([]);
        setPeriods([]);
        form.reset();
      } else {
        setError(result.error);
      }
      await refresh();
    } catch (submitError) {
      console.error("Failed to send the Ramadan request:", submitError);
      setError(NETWORK_ERROR);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={styles.layout}>
      <section className={styles.panel} aria-label="Calendrier">
        <h3>Calendrier interactif / رزنامة العروض</h3>
        {loadState === "loading" && (
          <p className={styles.calendarLoading} role="status">Chargement du calendrier... / جاري تحميل الرزنامة</p>
        )}
        {loadState === "ready" && (
          <RamadanCalendar getStatus={getStatus} selectedDays={days} onDayClick={toggleDay} />
        )}
        {loadState === "error" && (
          <div className={`${styles.notice} ${styles.error}`} role="alert">
            <p>Impossible de charger le calendrier. / تعذر تحميل الرزنامة.</p>
            <button type="button" className={styles.primary} onClick={() => { setLoadState("loading"); void refresh(); }}>
              Réessayer / إعادة المحاولة
            </button>
          </div>
        )}
        <p className={styles.hint}>
          Choisissez une ou plusieurs dates, puis les périodes. Les quatre points de chaque jour indiquent, dans l&apos;ordre : matin, après-midi, fin d&apos;après-midi et soirée.
        </p>
        <p className={`${styles.hint} ${styles.arabic}`} lang="ar">
          اختاروا نهار، وبعد حدّدوا الفترة. يمكن اختيار أكثر من تاريخ.
        </p>
      </section>

      <section className={styles.panel} aria-label="Demande">
        <h3>Votre demande / معلومات الطلب</h3>
        <form onSubmit={handleSubmit}>
          <TextField name="person" label="Nom et prénom / الاسم واللقب *" placeholder="Votre nom complet" autoComplete="name" maxLength={100} required />
          <TextField name="organization" label="Club / société / اسم النادي أو الشركة *" placeholder="Nom de votre organisme" autoComplete="organization" maxLength={120} required />
          <SelectField name="organizationType" label="Type d'organisme / نوع الهيكل *" options={RAMADAN_ORGANIZATION_TYPES} />
          <TextField name="phone" type="tel" label="Téléphone / رقم الهاتف *" placeholder="+216 ..." autoComplete="tel" maxLength={24} required />
          <TextField name="email" type="email" label="E-mail / البريد الإلكتروني" placeholder="exemple@email.com" autoComplete="email" maxLength={160} />
          <TextField name="social" label="Facebook / Instagram (facultatif) / رابط الصفحة (اختياري)" placeholder="https://..." maxLength={200} />
          <SelectField name="eventType" label="Type d'événement / نوع العرض *" options={RAMADAN_EVENT_TYPES} />

          <span className={styles.label}>Dates sélectionnées / التواريخ المختارة *</span>
          <div className={styles.datesField} aria-live="polite">
            {sortedDays.length > 0
              ? sortedDays.map(formatRamadanDay).join(", ")
              : <span className={styles.datesPlaceholder}>Cliquez sur les dates du calendrier</span>}
          </div>

          <span className={styles.label} id="ramadan-periods">Période souhaitée / الفترة المطلوبة *</span>
          <div className={styles.periods} role="group" aria-labelledby="ramadan-periods">
            {RAMADAN_PERIODS.map((period) => {
              const isTaken = days.length > 0 && days.every((day) => getStatus({ day, period }) === "booked");
              return (
                <label key={period} className={`${styles.period} ${isTaken ? styles.periodDisabled : ""}`}>
                  <input
                    type="checkbox"
                    checked={periods.includes(period)}
                    disabled={isTaken && !periods.includes(period)}
                    onChange={() => togglePeriod(period)}
                  />
                  <span>{RAMADAN_PERIOD_LABELS[period].fr} / {RAMADAN_PERIOD_LABELS[period].ar}</span>
                  {isTaken && <em>Réservé</em>}
                </label>
              );
            })}
          </div>
          {excludedSlots.length > 0 && (
            <div className={styles.notice}>
              <p>Déjà réservé, non inclus dans votre demande / محجوز، غير مشمول في الطلب :</p>
              <p>{excludedSlots.map((slot) => `${formatRamadanDay(slot.day)} (${RAMADAN_PERIOD_LABELS[slot.period].fr})`).join(", ")}</p>
            </div>
          )}

          <TextField name="preferredTime" label="Horaire souhaité / التوقيت المقترح" placeholder="Ex. 10:00 ou 21:00" maxLength={60} />
          <TextField name="audience" type="number" label="Nombre estimé de spectateurs / العدد التقريبي للجمهور" placeholder="Ex. 100" min={1} max={10000} />
          <label className={styles.label} htmlFor="ramadan-technicalNeeds">Durée et besoins techniques / المدة والاحتياجات التقنية</label>
          <textarea id="ramadan-technicalNeeds" name="technicalNeeds" placeholder="Durée, son, éclairage, scène..." maxLength={1000} />

          <button className={styles.primary} type="submit" disabled={sending || loadState !== "ready"}>
            {sending ? "Envoi en cours... / جاري الإرسال" : "Envoyer la demande / إرسال الطلب"}
          </button>
          <p className={styles.hint}>* Champs obligatoires. L&apos;envoi de cette demande ne confirme pas la réservation.</p>
          <p className={`${styles.hint} ${styles.arabic}`} lang="ar">* خانات إجبارية. إرسال الطلب لا يعني تأكيد الحجز.</p>
        </form>

        <div ref={feedbackRef} aria-live="polite">
          {error && <div className={`${styles.notice} ${styles.error}`} role="alert"><p>{error}</p></div>}
          {dossierNum && (
            <div className={`${styles.notice} ${styles.success}`}>
              <p>Votre demande <strong>{dossierNum}</strong> est enregistrée. L&apos;équipe Les Jumelles vous contactera pour confirmer les dates.</p>
              <p className={styles.arabic} lang="ar">تم تسجيل طلبكم عدد <strong dir="ltr">{dossierNum}</strong>، وسيتم تأكيد التواريخ من طرف الإدارة.</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function TextField({ name, label, ...inputProps }: { name: string; label: string } & React.ComponentProps<"input">) {
  return (
    <>
      <label className={styles.label} htmlFor={`ramadan-${name}`}>{label}</label>
      <input id={`ramadan-${name}`} name={name} {...inputProps} />
    </>
  );
}

function SelectField({ name, label, options }: { name: string; label: string; options: readonly string[] }) {
  return (
    <>
      <label className={styles.label} htmlFor={`ramadan-${name}`}>{label}</label>
      <select id={`ramadan-${name}`} name={name} defaultValue="" required>
        <option value="">Choisir / اختار</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </>
  );
}
