import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  MAIN_SLOT_PERIODS,
  RAMADAN_DAYS,
  formatRamadanSlot,
  fromDayKey,
  parseRamadanSlots,
  slotKey,
  toDayKey,
  type MainSlot,
  type RamadanSlot,
} from "@/lib/ramadan";
import { UserFacingError } from "@/lib/server/errors";

type Transaction = Prisma.TransactionClient;

/** Hidden from the administration, but the row stays in the database. */
export const DELETED_STATUS = "deleted";

/** One lock for both calendars: two confirmations can never be decided at the same time. */
const CALENDAR_LOCK_ID = 20270208;

let ramadanTablesReady: Promise<void> | null = null;

async function lockCalendars(tx: Transaction) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CALENDAR_LOCK_ID}::bigint)`;
}

/**
 * Creates the two Ramadan tables, and their later columns, when they are missing. Rows
 * already there are kept: the new columns only receive their default value.
 *
 * Reservations are never deleted: releasing one clears "activeKey", whose unique
 * constraint is what makes a double reservation impossible in the database itself.
 */
export async function ensureRamadanTables() {
  ramadanTablesReady ??= prisma.$transaction(async (tx) => {
    await lockCalendars(tx);
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS "ramadan_requests" (
        "id" SERIAL PRIMARY KEY,
        "dossierNum" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "person" TEXT NOT NULL,
        "organization" TEXT NOT NULL,
        "organizationType" TEXT NOT NULL,
        "phone" TEXT NOT NULL,
        "email" TEXT NOT NULL DEFAULT '',
        "social" TEXT NOT NULL DEFAULT '',
        "eventType" TEXT NOT NULL,
        "preferredTime" TEXT NOT NULL DEFAULT '',
        "audience" INTEGER,
        "technicalNeeds" TEXT NOT NULL DEFAULT '',
        "requestedSlots" JSONB NOT NULL,
        "adminNotes" TEXT NOT NULL DEFAULT '',
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `;
    await tx.$executeRaw`
      ALTER TABLE "ramadan_requests"
        ADD COLUMN IF NOT EXISTS "totalPrice" DOUBLE PRECISION NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "advancePayment" DOUBLE PRECISION NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "remainingAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "privateNotes" TEXT NOT NULL DEFAULT ''
    `;
    await tx.$executeRaw`
      CREATE UNIQUE INDEX IF NOT EXISTS "ramadan_requests_dossierNum_key"
      ON "ramadan_requests" ("dossierNum")
    `;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS "ramadan_reservations" (
        "id" SERIAL PRIMARY KEY,
        "day" TEXT NOT NULL,
        "period" TEXT NOT NULL,
        "activeKey" TEXT,
        "requestId" INTEGER,
        "label" TEXT NOT NULL DEFAULT '',
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "releasedAt" TIMESTAMP(3),
        CONSTRAINT "ramadan_reservations_requestId_fkey" FOREIGN KEY ("requestId")
          REFERENCES "ramadan_requests" ("id") ON DELETE SET NULL ON UPDATE CASCADE
      )
    `;
    await tx.$executeRaw`
      CREATE UNIQUE INDEX IF NOT EXISTS "ramadan_reservations_activeKey_key"
      ON "ramadan_reservations" ("activeKey")
    `;
  }).then(() => undefined).catch((error) => {
    ramadanTablesReady = null;
    throw error;
  });

  await ramadanTablesReady;
}

/** Every confirmation, in either calendar, goes through here. */
export async function withCalendarLock<T>(work: (tx: Transaction) => Promise<T>) {
  await ensureRamadanTables();
  return prisma.$transaction(async (tx) => {
    await lockCalendars(tx);
    return work(tx);
  }, { maxWait: 10_000, timeout: 15_000 });
}

export function findActiveReservations(db: Transaction = prisma) {
  return db.ramadanReservation.findMany({
    where: { activeKey: { not: null } },
    orderBy: [{ day: "asc" }, { id: "asc" }],
  });
}

/** The dates a request holds or, when it holds none, those it asks for. */
export async function findRequestSlots(db: Transaction, request: { id: number; requestedSlots: unknown }) {
  const reserved = parseRamadanSlots(await db.ramadanReservation.findMany({
    where: { requestId: request.id, activeKey: { not: null } },
  }));
  return reserved.length > 0 ? reserved : parseRamadanSlots(request.requestedSlots);
}

/** Everything the quote and the contract need. Check the access before calling it. */
export async function findRequestWithSlots(id: number) {
  await ensureRamadanTables();
  const request = await prisma.ramadanRequest.findUnique({ where: { id } });
  if (!request || request.status === DELETED_STATUS) return null;
  return { ...request, slots: await findRequestSlots(prisma, request) };
}

/**
 * Bookings of the main calendar in the months of Ramadan, one entry per Ramadan period used.
 * The days just before and after Ramadan are included, so that both calendars show the same
 * thing. A day whose two main slots are confirmed is full: nothing is left for Ramadan.
 */
export async function findMainOccupations(statuses: string[], db: Transaction = prisma) {
  const months = [...new Map(RAMADAN_DAYS.map((day) => {
    const { year, month } = fromDayKey(day);
    return [`${year}-${month}`, { year, month }];
  })).values()];
  const bookings = await db.booking.findMany({
    where: { status: { in: statuses }, OR: months },
    select: { dossierNum: true, date: true, month: true, year: true, slot: true, status: true },
  });

  const confirmedKeys = new Set(bookings
    .filter((booking) => booking.status === "confirmed")
    .map((booking) => `${toDayKey(booking.year, booking.month, booking.date)}:${booking.slot}`));

  return bookings.flatMap((booking) => {
    const day = toDayKey(booking.year, booking.month, booking.date);
    const confirmed = booking.status === "confirmed";
    const periods = [...(MAIN_SLOT_PERIODS[booking.slot as MainSlot] ?? [])];
    if (confirmed && booking.slot === "soiree" && confirmedKeys.has(`${day}:matinee`)) periods.push("fin_apres_midi");
    return periods.map((period) => ({ day, period, dossierNum: booking.dossierNum, confirmed }));
  });
}

/** Main calendar → is this slot free for a main booking? Call it inside withCalendarLock. */
export async function assertMainSlotFree(
  tx: Transaction,
  slot: { date: number; month: number; year: number; slot: MainSlot },
  bookingId: number,
) {
  const confirmed = await tx.booking.findFirst({
    where: { ...slot, id: { not: bookingId }, status: "confirmed" },
    select: { dossierNum: true },
  });
  if (confirmed) {
    throw new UserFacingError(`Ce créneau est déjà confirmé pour un autre client (dossier ${confirmed.dossierNum}).`);
  }

  const day = toDayKey(slot.year, slot.month, slot.date);
  const reservation = await tx.ramadanReservation.findFirst({
    where: { activeKey: { in: MAIN_SLOT_PERIODS[slot.slot].map((period) => slotKey({ day, period })) } },
    include: { request: { select: { dossierNum: true } } },
  });
  if (reservation) {
    const owner = reservation.request ? `dossier ${reservation.request.dossierNum}` : "période bloquée";
    throw new UserFacingError(`Ce créneau est déjà réservé dans le calendrier Ramadan 2027 (${owner}).`);
  }
}

/** Ramadan calendar → are all these slots free in both calendars? Call it inside withCalendarLock. */
export async function assertRamadanSlotsFree(tx: Transaction, slots: RamadanSlot[], requestId: number | null) {
  const reservations = await findActiveReservations(tx);
  const wanted = new Set(slots.map(slotKey));
  // What the request already holds stays its own, even if the main calendar became full since.
  reservations
    .filter((item) => requestId !== null && item.requestId === requestId)
    .forEach((item) => wanted.delete(slotKey(item as RamadanSlot)));
  const taken = [...reservations, ...await findMainOccupations(["confirmed"], tx)]
    .filter((item) => wanted.has(slotKey(item as RamadanSlot)));

  if (taken.length > 0) {
    const labels = [...new Set(taken.map((item) => formatRamadanSlot(item as RamadanSlot)))];
    throw new UserFacingError(`Déjà réservé : ${labels.join(", ")}. Retirez ces créneaux avant de valider. / فترات محجوزة، يرجى إلغاء اختيارها قبل التأكيد.`);
  }
}

