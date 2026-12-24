"use server";

import type { Booking, Prisma } from "@/lib/generated/prisma/client";
import { sendBookingNotificationEmail } from "@/lib/email/booking-notification";
import { calculateBookingPrice } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { RAMADAN_WAITING_STATUSES, fromDayKey, getMainSlotForPeriod, parseRamadanSlots, type MainSlot, type RamadanSlot } from "@/lib/ramadan";
import { createDossierNumber } from "@/lib/server/dossier";
import { UserFacingError, toActionFailure } from "@/lib/server/errors";
import { assertMainSlotFree, ensureRamadanTables, findActiveReservations, withCalendarLock } from "@/lib/server/ramadan";
import { getClientKey, isRateLimited, recordAttempt } from "@/lib/server/rate-limit";
import { revalidatePath } from "next/cache";
import { requireAdminSession } from "./auth";
import { getSettingsAction } from "./settings";

const LEGACY_EXTRA_KEYS = ["decoration", "sonorisation", "climatisation", "traiteur", "autres"] as const;
const BOOKING_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_BOOKINGS_PER_WINDOW = 10;
const MAX_ADMIN_NOTES_LENGTH = 10_000;

type BookingExtraKey = (typeof LEGACY_EXTRA_KEYS)[number];
export type BookingExtras = Record<string, boolean>;

export interface PublicBookingAvailability {
  date: number;
  month: number;
  year: number;
  slot: "matinee" | "soiree";
  status: "pending" | "confirmed";
  pendingCount: number;
  /** The slot is taken by the Ramadan 2027 calendar rather than by a booking. */
  takenByRamadan: boolean;
}

let bookingExtrasColumnReady: Promise<void> | null = null;

// Type definitions to mirror local structures and guarantee strict typing
export interface BookingData {
  date: number;
  month: number;
  year: number;
  slot: "matinee" | "soiree";
  name: string;
  phone: string;
  eventType: string;
  specialNeeds?: string;
  extras: BookingExtras;
}

type BookingStatus = "pending" | "confirmed" | "rejected" | "cancelled";
/** Hidden from the whole site, but the row stays in the database. */
const DELETED_STATUS = "deleted";

function normalizeExtras(extras?: BookingExtras | null): BookingExtras {
  const normalized: BookingExtras = {};

  Object.entries(extras || {}).forEach(([key, value]) => {
    normalized[key] = Boolean(value);
  });

  LEGACY_EXTRA_KEYS.forEach((key) => {
    normalized[key] = Boolean(normalized[key]);
  });

  return normalized;
}

function parseStoredExtras(value: unknown): BookingExtras {
  if (!value) {
    return {};
  }

  if (typeof value === "string") {
    try {
      return normalizeExtras(JSON.parse(value) as BookingExtras);
    } catch {
      return {};
    }
  }

  if (typeof value === "object") {
    return normalizeExtras(value as BookingExtras);
  }

  return {};
}

function buildLegacyExtras(extras: BookingExtras): Record<BookingExtraKey, boolean> {
  return {
    decoration: Boolean(extras.decoration),
    sonorisation: Boolean(extras.sonorisation),
    climatisation: Boolean(extras.climatisation),
    traiteur: Boolean(extras.traiteur),
    autres: Boolean(extras.autres),
  };
}

function buildBookingExtras(booking: {
  decoration: boolean;
  sonorisation: boolean;
  climatisation: boolean;
  traiteur: boolean;
  autres: boolean;
  extrasData?: unknown;
}): BookingExtras {
  return normalizeExtras({
    decoration: booking.decoration,
    sonorisation: booking.sonorisation,
    climatisation: booking.climatisation,
    traiteur: booking.traiteur,
    autres: booking.autres,
    ...parseStoredExtras(booking.extrasData),
  });
}

function toPrismaJson(value: BookingExtras): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function assertBookingSubmissionAllowed() {
  const attemptKey = `booking:${await getClientKey()}`;

  if (isRateLimited(attemptKey, MAX_BOOKINGS_PER_WINDOW, BOOKING_RATE_LIMIT_WINDOW_MS)) {
    throw new UserFacingError(
      "Trop de demandes depuis cette connexion. Réessayez plus tard ou contactez-nous par téléphone."
    );
  }

  recordAttempt(attemptKey, BOOKING_RATE_LIMIT_WINDOW_MS);
}

function assertPositiveInteger(value: unknown, label: string) {
  if (!Number.isInteger(value) || Number(value) <= 0) {
    throw new UserFacingError(`${label} invalide.`);
  }
}

function validateBookingDate(
  day: unknown,
  month: unknown,
  year: unknown,
  // An existing booking keeps its own year, even once that year is over.
  options: { allowPast?: boolean; existingYear?: number } = {}
) {
  if (!Number.isInteger(day) || Number(day) < 1 || Number(day) > 31) {
    throw new UserFacingError("Date invalide.");
  }

  if (!Number.isInteger(month) || Number(month) < 0 || Number(month) > 11) {
    throw new UserFacingError("Mois invalide.");
  }

  const currentYear = new Date().getFullYear();
  if (
    !Number.isInteger(year) ||
    Number(year) < Math.min(currentYear, options.existingYear ?? currentYear) ||
    Number(year) > currentYear + 5
  ) {
    throw new UserFacingError("Année invalide.");
  }

  const eventDate = new Date(Number(year), Number(month), Number(day));
  if (
    eventDate.getFullYear() !== Number(year) ||
    eventDate.getMonth() !== Number(month) ||
    eventDate.getDate() !== Number(day)
  ) {
    throw new UserFacingError("Date invalide.");
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (!options.allowPast && eventDate < today) {
    throw new UserFacingError("La date sélectionnée est déjà passée.");
  }
}

function validateSlot(slot: unknown): asserts slot is "matinee" | "soiree" {
  if (slot !== "matinee" && slot !== "soiree") {
    throw new UserFacingError("Créneau horaire invalide.");
  }
}

function sanitizeText(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function validatePhoneNumber(phone: string) {
  if (!/^[+\d\s()./-]{6,32}$/.test(phone)) {
    throw new UserFacingError("Numéro de téléphone invalide.");
  }

  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new UserFacingError("Numéro de téléphone invalide.");
  }
}

function sanitizeAmount(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1_000_000);
}

function assertValidStatus(status: unknown): asserts status is BookingStatus {
  if (
    status !== "pending" &&
    status !== "confirmed" &&
    status !== "rejected" &&
    status !== "cancelled"
  ) {
    throw new UserFacingError("Statut invalide.");
  }
}

function toBookingRecord(booking: Booking) {
  return {
    id: booking.id,
    dossierNum: booking.dossierNum,
    date: booking.date,
    month: booking.month,
    year: booking.year,
    slot: booking.slot as MainSlot,
    status: booking.status as BookingStatus,
    name: booking.name,
    phone: booking.phone,
    eventType: booking.eventType,
    specialNeeds: booking.specialNeeds || "",
    extras: buildBookingExtras(booking),
    totalPrice: booking.totalPrice || 0,
    advancePayment: booking.advancePayment || 0,
    remainingAmount: booking.remainingAmount || 0,
    adminNotes: booking.adminNotes || "",
    createdAt: booking.createdAt.toISOString(),
  };
}

function revalidateBookingPaths() {
  revalidatePath("/(admin)/dashboard");
  revalidatePath("/");
}

async function ensureBookingExtrasColumn() {
  if (!bookingExtrasColumnReady) {
    bookingExtrasColumnReady = prisma.$executeRaw`
      ALTER TABLE "Booking"
      ADD COLUMN IF NOT EXISTS "extrasData" JSONB NOT NULL DEFAULT '{}'::jsonb
    `.then(() => undefined).catch((error) => {
      bookingExtrasColumnReady = null;
      throw error;
    });
  }

  await bookingExtrasColumnReady;
}

/**
 * Fetch anonymous slot availability for the public booking calendar, including the slots
 * used by the Ramadan 2027 calendar.
 * It intentionally excludes names, phone numbers, dossier numbers, payments and notes.
 */
export async function getPublicAvailabilityAction(): Promise<PublicBookingAvailability[]> {
  try {
    await ensureRamadanTables();
    const [dbBookings, ramadanReservations, ramadanRequests] = await Promise.all([
      prisma.booking.findMany({
        where: { status: { in: ["pending", "confirmed"] } },
        select: { date: true, month: true, year: true, slot: true, status: true },
      }),
      findActiveReservations(),
      prisma.ramadanRequest.findMany({
        where: { status: { in: RAMADAN_WAITING_STATUSES } },
        select: { requestedSlots: true },
      }),
    ]);

    const bySlot = new Map<string, PublicBookingAvailability>();
    const getEntry = (date: number, month: number, year: number, slot: MainSlot) => {
      const key = `${year}-${month}-${date}-${slot}`;
      let entry = bySlot.get(key);
      if (!entry) {
        entry = { date, month, year, slot, status: "pending", pendingCount: 0, takenByRamadan: false };
        bySlot.set(key, entry);
      }
      return entry;
    };
    const getEntryForPeriod = ({ day, period }: RamadanSlot) => {
      const slot = getMainSlotForPeriod(period);
      const { date, month, year } = fromDayKey(day);
      return slot ? getEntry(date, month, year, slot) : null;
    };

    dbBookings.forEach((booking) => {
      if (booking.slot !== "matinee" && booking.slot !== "soiree") return;
      const entry = getEntry(booking.date, booking.month, booking.year, booking.slot);
      if (booking.status === "confirmed") entry.status = "confirmed";
      else entry.pendingCount += 1;
    });

    ramadanReservations.forEach((reservation) => {
      const entry = getEntryForPeriod(reservation as RamadanSlot);
      if (!entry) return;
      entry.status = "confirmed";
      entry.takenByRamadan = true;
    });

    ramadanRequests.forEach((request) => {
      // A request covering the morning and the afternoon counts once for the same "matinée".
      const entries = new Set(parseRamadanSlots(request.requestedSlots).map(getEntryForPeriod));
      entries.forEach((entry) => {
        if (entry) entry.pendingCount += 1;
      });
    });

    return Array.from(bySlot.values());
  } catch (error) {
    console.error("[Prisma getPublicAvailabilityAction Error]:", error);
    throw new Error("Impossible de charger les disponibilités.");
  }
}

/**
 * Fetch all bookings from the Neon PostgreSQL database for authenticated admins only.
 */
export async function getBookingsAction() {
  try {
    await requireAdminSession();
    await ensureBookingExtrasColumn();

    const dbBookings = await prisma.booking.findMany({
      where: { status: { not: DELETED_STATUS } },
      orderBy: { createdAt: "desc" },
    });

    return { success: true as const, bookings: dbBookings.map(toBookingRecord) };
  } catch (error) {
    console.error("[Prisma getBookingsAction Error]:", error);
    return toActionFailure(error, "Impossible de charger les réservations.");
  }
}

/** Same rule as the calendar: a requested slot can be requested again, a reserved one cannot. */
async function assertMainSlotStillOpen(slot: { date: number; month: number; year: number; slot: MainSlot }) {
  try {
    await ensureRamadanTables();
    await assertMainSlotFree(prisma, slot, 0);
  } catch (error) {
    // The admin version of the message names the other file: keep it out of the public site.
    throw error instanceof UserFacingError
      ? new UserFacingError("Ce créneau vient d'être réservé. Choisissez une autre date ou un autre créneau.")
      : error;
  }
}

/**
 * Create a new booking with a unique dossier number starting with JUM-XXXX.
 */
export async function createBookingAction(data: BookingData) {
  try {
    await assertBookingSubmissionAllowed();
    await ensureBookingExtrasColumn();

    const safeName = sanitizeText(data.name, 100);
    const safePhone = sanitizeText(data.phone, 24);
    const safeEventType = sanitizeText(data.eventType, 80);
    const safeSpecialNeeds = sanitizeText(data.specialNeeds, 500);

    if (!safeName || !safePhone || !safeEventType) {
      throw new UserFacingError("Nom, téléphone et type d'événement sont obligatoires.");
    }

    validatePhoneNumber(safePhone);

    validateSlot(data.slot);
    validateBookingDate(data.date, data.month, data.year);

    if (typeof data.extras !== "object" || data.extras === null) {
      throw new UserFacingError("Options de réservation invalides.");
    }

    const requestedSlot = { date: data.date, month: data.month, year: data.year, slot: data.slot };
    await assertMainSlotStillOpen(requestedSlot);

    // The price and the list of options always come from the settings, never from the browser.
    const settings = await getSettingsAction();
    const requestedExtras = data.extras;
    const safeExtras = normalizeExtras(Object.fromEntries(
      Object.keys(settings.extras).map((key) => [key, requestedExtras[key] === true]),
    ));
    const legacyExtras = buildLegacyExtras(safeExtras);

    const dossierNum = await createDossierNumber("JUM", async (candidate) =>
      Boolean(await prisma.booking.findUnique({ where: { dossierNum: candidate }, select: { id: true } })),
    );

    const totalPrice = calculateBookingPrice(safeEventType, safeExtras, settings);
    const newBooking = await prisma.booking.create({
      data: {
        dossierNum,
        ...requestedSlot,
        status: "pending",
        name: safeName,
        phone: safePhone,
        eventType: safeEventType,
        specialNeeds: safeSpecialNeeds,
        decoration: legacyExtras.decoration,
        sonorisation: legacyExtras.sonorisation,
        climatisation: legacyExtras.climatisation,
        traiteur: legacyExtras.traiteur,
        autres: legacyExtras.autres,
        extrasData: toPrismaJson(safeExtras),
        totalPrice,
        remainingAmount: totalPrice,
      },
    });

    revalidateBookingPaths();

    try {
      await sendBookingNotificationEmail(toBookingRecord(newBooking), settings);
    } catch (emailError) {
      console.error("[Booking notification email Error]:", emailError);
    }

    return { success: true as const, dossierNum: newBooking.dossierNum };
  } catch (error) {
    console.error("[Prisma createBookingAction Error]:", error);
    return toActionFailure(
      error,
      "Impossible d'enregistrer la réservation pour le moment. Veuillez réessayer.",
    );
  }
}

/**
 * Archive a booking as rejected to preserve traceability.
 */
export async function rejectBookingAction(id: number) {
  try {
    await requireAdminSession();
    assertPositiveInteger(id, "Réservation");
    await ensureBookingExtrasColumn();

    const existing = await prisma.booking.findUnique({
      where: { id },
    });

    if (!existing || existing.status === DELETED_STATUS) {
      throw new UserFacingError("Réservation introuvable.");
    }

    const timestamp = new Date().toISOString();
    const updated = await prisma.booking.update({
      where: { id },
      data: {
        status: "rejected",
        adminNotes: `${existing.adminNotes || ""}\n[${timestamp}] Demande refusée par l'administration.`.trim(),
      },
    });

    revalidateBookingPaths();
    return { success: true as const, booking: toBookingRecord(updated) };
  } catch (error) {
    console.error("[Prisma rejectBookingAction Error]:", error);
    return toActionFailure(error, "Échec du rejet de la réservation.");
  }
}

/**
 * Move a confirmed or rejected booking back to pending while preserving traceability.
 */
export async function cancelBookingAction(id: number) {
  try {
    await requireAdminSession();
    assertPositiveInteger(id, "Réservation");
    await ensureBookingExtrasColumn();

    const existing = await prisma.booking.findUnique({
      where: { id },
    });

    if (!existing || existing.status === DELETED_STATUS) {
      throw new UserFacingError("Réservation introuvable.");
    }

    const timestamp = new Date().toISOString();
    const previousState = existing.status === "confirmed" ? "Réservation confirmée" : "Demande refusée";
    const updated = await prisma.booking.update({
      where: { id },
      data: {
        status: "pending",
        adminNotes: `${existing.adminNotes || ""}\n[${timestamp}] ${previousState} remise en attente par l'administration.`.trim(),
      },
    });

    revalidateBookingPaths();
    return { success: true as const, booking: toBookingRecord(updated) };
  } catch (error) {
    console.error("[Prisma cancelBookingAction Error]:", error);
    return toActionFailure(error, "Échec de la remise en attente de la réservation.");
  }
}

/**
 * Removes a refused request from the administration. Nothing is erased: the row is only marked.
 */
export async function deleteBookingAction(id: number) {
  try {
    await requireAdminSession();
    assertPositiveInteger(id, "Réservation");

    // The condition is part of the update: a request restored in the meantime is left alone.
    const { count } = await prisma.booking.updateMany({
      where: { id, status: { in: ["rejected", "cancelled"] } },
      data: { status: DELETED_STATUS },
    });
    if (count === 0) throw new UserFacingError("Seule une demande refusée peut être supprimée.");

    revalidateBookingPaths();
    return { success: true as const, booking: null };
  } catch (error) {
    console.error("[Prisma deleteBookingAction Error]:", error);
    return toActionFailure(error, "Échec de la suppression de la demande.");
  }
}

/**
 * Update details of a booking, including pricing and adminNotes.
 */
export async function updateBookingAction(id: number, data: {
  date?: number;
  month?: number;
  year?: number;
  slot?: "matinee" | "soiree";
  name?: string;
  phone?: string;
  eventType?: string;
  specialNeeds?: string;
  extras?: BookingExtras;
  totalPrice?: number;
  advancePayment?: number;
  adminNotes?: string;
  status?: BookingStatus;
}) {
  try {
    await requireAdminSession();
    assertPositiveInteger(id, "Réservation");
    await ensureBookingExtrasColumn();

    const existing = await prisma.booking.findUnique({
      where: { id },
    });

    if (!existing || existing.status === DELETED_STATUS) {
      throw new UserFacingError("Réservation introuvable.");
    }

    if (!data || typeof data !== "object") {
      throw new UserFacingError("Données de réservation invalides.");
    }

    const updateData: Record<string, string | number | boolean | Prisma.InputJsonValue> = {};
    const nextDate = data.date ?? existing.date;
    const nextMonth = data.month ?? existing.month;
    const nextYear = data.year ?? existing.year;
    validateBookingDate(nextDate, nextMonth, nextYear, { allowPast: true, existingYear: existing.year });
    if (data.date !== undefined) updateData.date = data.date;
    if (data.month !== undefined) updateData.month = data.month;
    if (data.year !== undefined) updateData.year = data.year;
    if (data.slot !== undefined) {
      validateSlot(data.slot);
      updateData.slot = data.slot;
    }
    if (data.name !== undefined) {
      const safeName = sanitizeText(data.name, 100);
      if (!safeName) throw new UserFacingError("Nom invalide.");
      updateData.name = safeName;
    }
    if (data.phone !== undefined && data.phone !== existing.phone) {
      const safePhone = sanitizeText(data.phone, 24);
      validatePhoneNumber(safePhone);
      updateData.phone = safePhone;
    }
    if (data.eventType !== undefined) {
      const safeEventType = sanitizeText(data.eventType, 80);
      if (!safeEventType) throw new UserFacingError("Type d'événement invalide.");
      updateData.eventType = safeEventType;
    }
    if (data.specialNeeds !== undefined) updateData.specialNeeds = sanitizeText(data.specialNeeds, 500);
    if (data.totalPrice !== undefined) updateData.totalPrice = sanitizeAmount(data.totalPrice);
    if (data.advancePayment !== undefined) updateData.advancePayment = sanitizeAmount(data.advancePayment);
    if (data.totalPrice !== undefined || data.advancePayment !== undefined) {
      const total = data.totalPrice !== undefined ? sanitizeAmount(data.totalPrice) : existing.totalPrice;
      const advance = data.advancePayment !== undefined ? sanitizeAmount(data.advancePayment) : existing.advancePayment;
      updateData.remainingAmount = Math.max(0, total - advance);
    }
    if (data.adminNotes !== undefined) updateData.adminNotes = sanitizeText(data.adminNotes, MAX_ADMIN_NOTES_LENGTH);
    if (data.status !== undefined) {
      assertValidStatus(data.status);
      updateData.status = data.status;
    }

    const nextAdvancePayment =
      data.advancePayment !== undefined
        ? sanitizeAmount(data.advancePayment)
        : existing.advancePayment;
    const nextSlot = data.slot ?? (existing.slot as "matinee" | "soiree");
    const nextStatus = data.status ?? (existing.status as BookingStatus);
    const hasDateChanged =
      nextDate !== existing.date ||
      nextMonth !== existing.month ||
      nextYear !== existing.year ||
      nextSlot !== existing.slot;

    if (nextStatus === "confirmed" && (nextAdvancePayment || 0) <= 0) {
      throw new UserFacingError("Le montant d'avance est obligatoire avant de confirmer la réservation.");
    }

    if (data.extras !== undefined) {
      const safeExtras = normalizeExtras(data.extras);
      const legacyExtras = buildLegacyExtras(safeExtras);
      updateData.decoration = legacyExtras.decoration;
      updateData.sonorisation = legacyExtras.sonorisation;
      updateData.climatisation = legacyExtras.climatisation;
      updateData.traiteur = legacyExtras.traiteur;
      updateData.autres = legacyExtras.autres;
      updateData.extrasData = toPrismaJson(safeExtras);
    }

    if (hasDateChanged) {
      const timestamp = new Date().toISOString();
      const previousSlot = existing.slot === "matinee" ? "Matinée" : "Soirée";
      const newSlot = nextSlot === "matinee" ? "Matinée" : "Soirée";
      const trace = `[${timestamp}] Demande déplacée après accord client : ${existing.date}/${existing.month + 1}/${existing.year} ${previousSlot} -> ${nextDate}/${nextMonth + 1}/${nextYear} ${newSlot}.`;
      updateData.adminNotes = `${data.adminNotes !== undefined ? data.adminNotes.trim() : existing.adminNotes || ""}\n${trace}`.trim();
    }

    const nextMainSlot = { date: nextDate, month: nextMonth, year: nextYear, slot: nextSlot };
    const updated = nextStatus === "confirmed"
      ? await withCalendarLock(async (tx) => {
          // Read again under the lock: only a booking that still holds this slot skips the check.
          const holdsSlot = await tx.booking.findFirst({
            where: { id, status: "confirmed", ...nextMainSlot },
            select: { id: true },
          });
          if (!holdsSlot) await assertMainSlotFree(tx, nextMainSlot, id);
          return tx.booking.update({ where: { id }, data: updateData });
        })
      : await prisma.booking.update({ where: { id }, data: updateData });

    revalidateBookingPaths();

    return { success: true as const, booking: toBookingRecord(updated) };
  } catch (error) {
    console.error("[Prisma updateBookingAction Error]:", error);
    return toActionFailure(error, "Échec de la mise à jour de la réservation.");
  }
}
