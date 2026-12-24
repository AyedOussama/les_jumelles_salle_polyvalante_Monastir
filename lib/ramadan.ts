/**
 * Ramadan 2027 rules shared by the public form, both admin areas and the server.
 *
 * The first and last days depend on the moon: adjust them here once announced.
 * 9 March covers a 30-day month.
 */
export const RAMADAN_FIRST_DAY = "2027-02-08";
export const RAMADAN_LAST_DAY = "2027-03-09";

export const RAMADAN_PERIODS = ["matin", "apres_midi", "fin_apres_midi", "soiree"] as const;
export type RamadanPeriod = (typeof RAMADAN_PERIODS)[number];

export const RAMADAN_PERIOD_LABELS: Record<RamadanPeriod, { fr: string; ar: string }> = {
  matin: { fr: "Matin", ar: "صباح" },
  apres_midi: { fr: "Après-midi", ar: "بعد الظهر" },
  fin_apres_midi: { fr: "Fin d'après-midi", ar: "آخر النهار" },
  soiree: { fr: "Soirée", ar: "سهرة" },
};

export type MainSlot = "matinee" | "soiree";

/**
 * How the two calendars overlap. The main "matinée" (10h-16h) needs the morning and
 * the afternoon; the main "soirée" (20h-00h) is the Ramadan evening. The end of the
 * afternoon (16h-20h) has no equivalent in the main calendar: it is only taken when the
 * main calendar is full that day (see findMainOccupations).
 */
export const MAIN_SLOT_PERIODS: Record<MainSlot, RamadanPeriod[]> = {
  matinee: ["matin", "apres_midi"],
  soiree: ["soiree"],
};

export function getMainSlotForPeriod(period: RamadanPeriod): MainSlot | null {
  if (MAIN_SLOT_PERIODS.matinee.includes(period)) return "matinee";
  if (MAIN_SLOT_PERIODS.soiree.includes(period)) return "soiree";
  return null;
}

export const RAMADAN_ORGANIZATION_TYPES = [
  "Club de chant / نادي غناء",
  "Club de théâtre / نادي مسرح",
  "Boîte événementielle / شركة تنظيم تظاهرات",
  "Groupe artistique / فرقة فنية",
  "Association / جمعية",
  "Indépendant / مستقل",
  "Autre / آخر",
] as const;

export const RAMADAN_EVENT_TYPES = [
  "Spectacle musical / عرض غنائي",
  "Spectacle théâtral / عرض مسرحي",
  "Spectacle pour enfants / عرض للأطفال",
  "Spectacle humoristique / عرض كوميدي",
  "Soirée artistique / سهرة فنية",
  "Événement culturel / تظاهرة ثقافية",
  "Soirée de divertissement / سهرة ترفيهية",
  "Autre / آخر",
] as const;

export interface RamadanSlot {
  /** Calendar day, YYYY-MM-DD. */
  day: string;
  period: RamadanPeriod;
}

export type RamadanSlotStatus = "available" | "pending" | "booked";

export interface RamadanAvailability extends RamadanSlot {
  status: Exclude<RamadanSlotStatus, "available">;
}

export type RamadanRequestStatus = "pending" | "accepted" | "rejected";

export interface RamadanRequestInput {
  person: string;
  organization: string;
  organizationType: string;
  phone: string;
  email: string;
  social: string;
  eventType: string;
  preferredTime: string;
  audience: number | null;
  technicalNeeds: string;
  slots: RamadanSlot[];
}

export interface RamadanRequest extends Omit<RamadanRequestInput, "slots"> {
  id: number;
  dossierNum: string;
  status: RamadanRequestStatus;
  requestedSlots: RamadanSlot[];
  adminNotes: string;
  createdAt: string;
}

export interface RamadanReservation extends RamadanSlot {
  id: number;
  requestId: number | null;
  /** Reason of a manual block; empty when the reservation comes from a request. */
  label: string;
}

/** A booking of the main calendar that overlaps Ramadan, without any client detail. */
export interface MainCalendarOccupation extends RamadanSlot {
  dossierNum: string;
  confirmed: boolean;
}

export interface RamadanAdminData {
  requests: RamadanRequest[];
  reservations: RamadanReservation[];
  mainBookings: MainCalendarOccupation[];
}

export function slotKey(slot: RamadanSlot) {
  return `${slot.day}:${slot.period}`;
}

export function toDayKey(year: number, monthIndex: number, day: number) {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function fromDayKey(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  return { year, month: month - 1, date };
}

function listDays() {
  const days: string[] = [];
  const cursor = new Date(`${RAMADAN_FIRST_DAY}T00:00:00Z`);
  const last = new Date(`${RAMADAN_LAST_DAY}T00:00:00Z`);

  while (cursor <= last) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return days;
}

export const RAMADAN_DAYS = listDays();
const RAMADAN_DAY_SET = new Set(RAMADAN_DAYS);

export function isRamadanDay(day: unknown): day is string {
  return typeof day === "string" && RAMADAN_DAY_SET.has(day);
}

export function isRamadanPeriod(period: unknown): period is RamadanPeriod {
  return (RAMADAN_PERIODS as readonly unknown[]).includes(period);
}

export function todayInTunis() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tunis", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

export function isRamadanSeasonOver() {
  return todayInTunis() > RAMADAN_LAST_DAY;
}

export function formatRamadanDay(day: string) {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

export function formatRamadanSlot(slot: RamadanSlot) {
  return `${formatRamadanDay(slot.day)} · ${RAMADAN_PERIOD_LABELS[slot.period].fr}`;
}

export function sortRamadanSlots<T extends RamadanSlot>(slots: T[]): T[] {
  return [...slots].sort((a, b) =>
    a.day === b.day
      ? RAMADAN_PERIODS.indexOf(a.period) - RAMADAN_PERIODS.indexOf(b.period)
      : a.day < b.day ? -1 : 1,
  );
}

/** Keeps only real, distinct Ramadan slots. Used on every list coming from a browser or from JSON. */
export function parseRamadanSlots(value: unknown): RamadanSlot[] {
  if (!Array.isArray(value)) return [];
  const slots = new Map<string, RamadanSlot>();

  value.forEach((item) => {
    const { day, period } = (item ?? {}) as Partial<RamadanSlot>;
    if (!isRamadanDay(day) || !isRamadanPeriod(period)) return;
    slots.set(slotKey({ day, period }), { day, period });
  });

  return sortRamadanSlots([...slots.values()]);
}

export function validateRamadanRequest(input: unknown):
  | { valid: true; data: RamadanRequestInput }
  | { valid: false; error: string } {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (key: string, maxLength: number) =>
    typeof source[key] === "string" ? (source[key] as string).trim().slice(0, maxLength) : "";
  const fail = (error: string) => ({ valid: false as const, error });

  const data: RamadanRequestInput = {
    person: text("person", 100),
    organization: text("organization", 120),
    organizationType: text("organizationType", 80),
    phone: text("phone", 24),
    email: text("email", 160),
    social: text("social", 200),
    eventType: text("eventType", 80),
    preferredTime: text("preferredTime", 60),
    audience: null,
    technicalNeeds: text("technicalNeeds", 1000),
    slots: parseRamadanSlots(source.slots),
  };

  if (!data.person || !data.organization) {
    return fail("Le nom et l'organisme sont obligatoires. / الاسم واسم الهيكل إجباريان.");
  }
  if (!(RAMADAN_ORGANIZATION_TYPES as readonly string[]).includes(data.organizationType)) {
    return fail("Choisissez un type d'organisme. / اختاروا نوع الهيكل.");
  }
  const digits = data.phone.replace(/\D/g, "");
  if (!/^[+\d\s()./-]{6,32}$/.test(data.phone) || digits.length < 8 || digits.length > 15) {
    return fail("Numéro de téléphone invalide. / رقم الهاتف غير صحيح.");
  }
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
    return fail("Adresse e-mail invalide. / البريد الإلكتروني غير صحيح.");
  }
  if (!(RAMADAN_EVENT_TYPES as readonly string[]).includes(data.eventType)) {
    return fail("Choisissez un type d'événement. / اختاروا نوع العرض.");
  }
  if (source.audience !== null && source.audience !== undefined) {
    const audience = Number(source.audience);
    if (!Number.isInteger(audience) || audience < 1 || audience > 10_000) {
      return fail("Nombre de spectateurs invalide. / عدد الجمهور غير صحيح.");
    }
    data.audience = audience;
  }
  if (data.slots.length === 0) {
    return fail("Sélectionnez au moins une date et une période. / اختاروا تاريخا وفترة على الأقل.");
  }
  if (data.slots.some((slot) => slot.day < todayInTunis())) {
    return fail("Une des dates sélectionnées est déjà passée. / أحد التواريخ المختارة قد مضى.");
  }

  return { valid: true, data };
}
