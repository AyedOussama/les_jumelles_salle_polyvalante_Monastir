"use client";

import { useState } from "react";
import {
  RAMADAN_FIRST_DAY,
  RAMADAN_LAST_DAY,
  RAMADAN_PERIODS,
  RAMADAN_PERIOD_LABELS,
  fromDayKey,
  isRamadanDay,
  toDayKey,
  todayInTunis,
  type RamadanSlot,
  type RamadanSlotStatus,
} from "@/lib/ramadan";
import styles from "./ramadan.module.css";

const MONTH_NAMES = [
  "Janvier / جانفي", "Février / فيفري", "Mars / مارس", "Avril / أفريل", "Mai / ماي", "Juin / جوان",
  "Juillet / جويلية", "Août / أوت", "Septembre / سبتمبر", "Octobre / أكتوبر", "Novembre / نوفمبر", "Décembre / ديسمبر",
];
const WEEK_DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const STATUS_LABELS: Record<RamadanSlotStatus, string> = {
  available: "disponible",
  pending: "en attente",
  booked: "réservé",
};
const DOT_CLASSES: Record<RamadanSlotStatus, string> = {
  available: styles.green,
  pending: styles.yellow,
  booked: styles.red,
};

const toMonthIndex = (day: string) => {
  const { year, month } = fromDayKey(day);
  return year * 12 + month;
};
const FIRST_MONTH = toMonthIndex(RAMADAN_FIRST_DAY);
const LAST_MONTH = toMonthIndex(RAMADAN_LAST_DAY);

interface RamadanCalendarProps {
  getStatus: (slot: RamadanSlot) => RamadanSlotStatus;
  selectedDays: string[];
  onDayClick: (day: string) => void;
  /** The administration can open fully booked and past days. */
  allowAllDays?: boolean;
}

export function RamadanCalendar({ getStatus, selectedDays, onDayClick, allowAllDays = false }: RamadanCalendarProps) {
  const today = todayInTunis();
  const [monthIndex, setMonthIndex] = useState(() =>
    Math.min(LAST_MONTH, Math.max(FIRST_MONTH, toMonthIndex(today))),
  );
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex % 12;
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const dayCount = new Date(year, month + 1, 0).getDate();

  return (
    <>
      <div className={styles.monthhead}>
        <button type="button" aria-label="Mois précédent" disabled={monthIndex <= FIRST_MONTH} onClick={() => setMonthIndex(monthIndex - 1)}>‹</button>
        <strong aria-live="polite">{MONTH_NAMES[month]} {year}</strong>
        <button type="button" aria-label="Mois suivant" disabled={monthIndex >= LAST_MONTH} onClick={() => setMonthIndex(monthIndex + 1)}>›</button>
      </div>
      <div className={styles.week} aria-hidden="true">
        {WEEK_DAYS.map((name) => <div key={name}>{name}</div>)}
      </div>
      <div className={styles.days}>
        {Array.from({ length: offset }, (_, index) => <div key={`offset-${index}`} />)}
        {Array.from({ length: dayCount }, (_, index) => {
          const date = index + 1;
          const day = toDayKey(year, month, date);
          const inRamadan = isRamadanDay(day);
          const statuses = RAMADAN_PERIODS.map((period) => ({ period, status: getStatus({ day, period }) }));
          const has = (wanted: RamadanSlotStatus) => statuses.some(({ status }) => status === wanted);
          // Outside Ramadan nothing can be chosen: any taken period shows the day as taken.
          const isFull = inRamadan ? statuses.every(({ status }) => status === "booked") : has("booked");
          const dayStatus = isFull ? "booked" : has("booked") ? "partial" : has("pending") ? "pending" : "available";
          const isOpen = inRamadan && (allowAllDays || (day >= today && dayStatus !== "booked"));
          const isSelected = selectedDays.includes(day);
          const weekDay = WEEK_DAYS[(offset + index) % 7];
          const showStatus = (allowAllDays || day >= today) && (inRamadan || dayStatus !== "available");
          const description = [
            ...(inRamadan ? [] : ["hors Ramadan"]),
            ...statuses
              .filter(({ status }) => inRamadan || (showStatus && status !== "available"))
              .map(({ period, status }) => `${RAMADAN_PERIOD_LABELS[period].fr} ${STATUS_LABELS[status]}`),
          ].join(", ");

          return (
            <button
              key={day}
              type="button"
              disabled={!isOpen}
              aria-pressed={isSelected}
              aria-label={`${weekDay} ${date} ${MONTH_NAMES[month].split(" / ")[0]} : ${description}`}
              title={description}
              onClick={() => onDayClick(day)}
              className={`${styles.day} ${showStatus ? styles[dayStatus] : styles.outside} ${isSelected ? styles.selected : ""}`}
            >
              {date}
              <small>{weekDay}</small>
              {showStatus && (
                <span className={styles.dots}>
                  {statuses.map(({ period, status }) => (
                    <i key={period} className={!inRamadan && status === "available" ? styles.grey : DOT_CLASSES[status]} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className={styles.legend}>
        <span><i className={`${styles.dot} ${styles.green}`} />Disponible / متاح</span>
        <span><i className={`${styles.dot} ${styles.yellow}`} />En attente / في الانتظار</span>
        <span><i className={`${styles.dot} ${styles.partialDot}`} />Partiellement réservé / محجوز جزئيا</span>
        <span><i className={`${styles.dot} ${styles.red}`} />Réservé / محجوز</span>
      </div>
    </>
  );
}
