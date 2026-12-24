"use server";

import type { Prisma } from "@/lib/generated/prisma/client";
import { sendRamadanNotificationEmail } from "@/lib/email/ramadan-notification";
import { prisma } from "@/lib/prisma";
import {
  formatRamadanSlot,
  isRamadanDay,
  isRamadanPeriod,
  parseRamadanSlots,
  slotKey,
  sortRamadanSlots,
  validateRamadanRequest,
  type RamadanAdminData,
  type RamadanAvailability,
  type RamadanPeriod,
  type RamadanRequestStatus,
  type RamadanSlot,
} from "@/lib/ramadan";
import { createDossierNumber } from "@/lib/server/dossier";
import { UserFacingError, toActionFailure } from "@/lib/server/errors";
import {
  assertRamadanSlotsFree,
  ensureRamadanTables,
  findActiveReservations,
  findMainOccupations,
  withCalendarLock,
} from "@/lib/server/ramadan";
import { clearAttempts, getClientKey, isRateLimited, recordAttempt } from "@/lib/server/rate-limit";
import {
  closeSession,
  getAdminPassword,
  openSession,
  requireRamadanAccess,
  timingSafeEqualString,
} from "@/lib/server/session";

const REQUEST_WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;
/** Hidden from the administration, but the row stays in the database. */
const DELETED_STATUS = "deleted";

/* ------------------------------------------------------------------ Public */

/** Free, requested and reserved periods, both calendars together. Never includes who asked. */
export async function getRamadanAvailabilityAction(): Promise<
  { success: true; availability: RamadanAvailability[] } | { success: false; error: string }
> {
  try {
    await ensureRamadanTables();
    const [reservations, requests, mainBookings] = await Promise.all([
      findActiveReservations(),
      prisma.ramadanRequest.findMany({ where: { status: "pending" }, select: { requestedSlots: true } }),
      findMainOccupations(["pending", "confirmed"]),
    ]);
    const statuses = new Map<string, RamadanAvailability>();
    const mark = ({ day, period }: RamadanSlot, status: RamadanAvailability["status"]) => {
      const key = slotKey({ day, period });
      if (status === "booked" || !statuses.has(key)) statuses.set(key, { day, period, status });
    };

    requests.forEach((request) => parseRamadanSlots(request.requestedSlots).forEach((slot) => mark(slot, "pending")));
    mainBookings.forEach((booking) => mark(booking, booking.confirmed ? "booked" : "pending"));
    reservations.forEach((reservation) => mark(reservation as RamadanSlot, "booked"));

    return { success: true, availability: sortRamadanSlots([...statuses.values()]) };
  } catch (error) {
    console.error("[getRamadanAvailabilityAction Error]:", error);
    return {
      success: false,
      error: "Impossible de charger le calendrier. / تعذر تحميل الرزنامة.",
    };
  }
}

export async function createRamadanRequestAction(input: unknown) {
  try {
    const attemptKey = `ramadan:${await getClientKey()}`;
    if (isRateLimited(attemptKey, MAX_REQUESTS_PER_WINDOW, REQUEST_WINDOW_MS)) {
      throw new UserFacingError(
        "Trop de demandes depuis cette connexion. Réessayez plus tard ou appelez-nous. / محاولات كثيرة، يرجى المحاولة لاحقا أو الاتصال بنا.",
      );
    }

    const validation = validateRamadanRequest(input);
    if (!validation.valid) throw new UserFacingError(validation.error);
    const { slots, ...fields } = validation.data;
    recordAttempt(attemptKey, REQUEST_WINDOW_MS);

    await ensureRamadanTables();
    await assertRamadanSlotsFree(prisma, slots, null).catch((error) => {
      throw error instanceof UserFacingError
        ? new UserFacingError(
          "Un des créneaux choisis vient d'être réservé. Le calendrier a été mis à jour. / تم حجز إحدى الفترات المختارة، تم تحديث الرزنامة.",
        )
        : error;
    });

    const dossierNum = await createDossierNumber("RAM", async (candidate) =>
      Boolean(await prisma.ramadanRequest.findUnique({ where: { dossierNum: candidate }, select: { id: true } })),
    );
    await prisma.ramadanRequest.create({
      data: { ...fields, dossierNum, status: "pending", requestedSlots: slots as unknown as Prisma.InputJsonValue },
    });

    try {
      await sendRamadanNotificationEmail(dossierNum, validation.data);
    } catch (emailError) {
      console.error("[Ramadan notification email Error]:", emailError);
    }

    return { success: true as const, dossierNum };
  } catch (error) {
    console.error("[createRamadanRequestAction Error]:", error);
    return toActionFailure(
      error,
      "Impossible d'enregistrer la demande pour le moment. Veuillez réessayer. / تعذر تسجيل الطلب، يرجى إعادة المحاولة.",
    );
  }
}

/* ---------------------------------------------------------------- Sign in */

function getRamadanCredentials() {
  const username = process.env.RAMADAN_ADMIN_USERNAME?.trim() || "admin";
  const password = process.env.RAMADAN_ADMIN_PASSWORD;
  if (password && password.length < 12) {
    throw new Error("RAMADAN_ADMIN_PASSWORD doit contenir au moins 12 caractères.");
  }
  return { username, password: password || getAdminPassword() };
}

export async function loginRamadanAdminAction(username: string, password: string) {
  const attemptKey = `ramadan-login:${await getClientKey()}`;
  if (isRateLimited(attemptKey, MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS)) {
    return {
      success: false as const,
      error: "Trop de tentatives. Réessayez dans quelques minutes. / محاولات كثيرة، يرجى الانتظار بضع دقائق.",
    };
  }

  try {
    const expected = getRamadanCredentials();
    const validUsername = timingSafeEqualString(String(username).trim().toLowerCase(), expected.username.toLowerCase());
    const validPassword = timingSafeEqualString(String(password), expected.password);

    if (validUsername && validPassword) {
      await openSession("ramadan-admin");
      clearAttempts(attemptKey);
      return { success: true as const };
    }
  } catch (error) {
    console.error("[Ramadan login configuration Error]:", error);
    return {
      success: false as const,
      error: "Connexion impossible : la configuration du serveur est incomplète.",
    };
  }

  recordAttempt(attemptKey, LOGIN_WINDOW_MS);
  return { success: false as const, error: "Identifiants incorrects / معلومات الدخول غير صحيحة" };
}

/** Leaves the private Ramadan page, whichever of the two sessions opened it. */
export async function logoutRamadanAdminAction() {
  await closeSession("ramadan-admin");
  await closeSession("admin");
  return { success: true as const };
}

/* ----------------------------------------------------------- Administration */

async function readAdminData(): Promise<RamadanAdminData> {
  const [requests, reservations, mainBookings] = await Promise.all([
    prisma.ramadanRequest.findMany({ where: { status: { not: DELETED_STATUS } }, orderBy: { createdAt: "desc" } }),
    findActiveReservations(),
    findMainOccupations(["pending", "confirmed"]),
  ]);

  return {
    requests: requests.map((request) => ({
      id: request.id,
      dossierNum: request.dossierNum,
      status: request.status as RamadanRequestStatus,
      person: request.person,
      organization: request.organization,
      organizationType: request.organizationType,
      phone: request.phone,
      email: request.email,
      social: request.social,
      eventType: request.eventType,
      preferredTime: request.preferredTime,
      audience: request.audience,
      technicalNeeds: request.technicalNeeds,
      requestedSlots: parseRamadanSlots(request.requestedSlots),
      adminNotes: request.adminNotes,
      createdAt: request.createdAt.toISOString(),
    })),
    reservations: reservations.map((reservation) => ({
      id: reservation.id,
      day: reservation.day,
      period: reservation.period as RamadanPeriod,
      requestId: reservation.requestId,
      label: reservation.label,
    })),
    mainBookings,
  };
}

/** Common frame of the admin actions: access check, work, then the up-to-date data. */
async function runAdminAction(name: string, fallback: string, work: () => Promise<void>) {
  try {
    await requireRamadanAccess();
    await ensureRamadanTables();
    await work();
    return { success: true as const, data: await readAdminData() };
  } catch (error) {
    console.error(`[${name} Error]:`, error);
    return toActionFailure(error, fallback);
  }
}

export async function getRamadanAdminDataAction() {
  return runAdminAction("getRamadanAdminDataAction", "Impossible de charger les demandes Ramadan.", async () => {});
}

function appendTrace(notes: string, trace: string) {
  return `${notes}\n[${new Date().toISOString()}] ${trace}`.trim();
}

/** Frees the periods without deleting anything: the rows stay as history. */
function releaseReservations(tx: Prisma.TransactionClient, where: Prisma.RamadanReservationWhereInput) {
  return tx.ramadanReservation.updateMany({
    where: { ...where, activeKey: { not: null } },
    data: { activeKey: null, releasedAt: new Date() },
  });
}

async function findRequest(tx: Prisma.TransactionClient, id: number) {
  const request = Number.isSafeInteger(id) ? await tx.ramadanRequest.findUnique({ where: { id } }) : null;
  if (!request || request.status === DELETED_STATUS) throw new UserFacingError("Demande introuvable.");
  return request;
}

/** Reserves exactly these periods for the request, whether it was already accepted or not. */
export async function acceptRamadanRequestAction(id: number, slotsInput: RamadanSlot[]) {
  return runAdminAction("acceptRamadanRequestAction", "Impossible d'accepter cette demande.", async () => {
    const slots = parseRamadanSlots(slotsInput);
    if (slots.length === 0) throw new UserFacingError("Choisissez au moins un créneau à réserver.");

    await withCalendarLock(async (tx) => {
      const request = await findRequest(tx, id);
      await assertRamadanSlotsFree(tx, slots, id);

      const keys = slots.map(slotKey);
      const kept = await tx.ramadanReservation.findMany({
        where: { requestId: id, activeKey: { in: keys } },
        select: { activeKey: true },
      });
      const keptKeys = new Set(kept.map((reservation) => reservation.activeKey));
      await releaseReservations(tx, { requestId: id, NOT: { activeKey: { in: keys } } });
      await tx.ramadanReservation.createMany({
        data: slots
          .filter((slot) => !keptKeys.has(slotKey(slot)))
          .map((slot) => ({ ...slot, activeKey: slotKey(slot), requestId: id })),
      });
      await tx.ramadanRequest.update({
        where: { id },
        data: {
          status: "accepted",
          adminNotes: appendTrace(request.adminNotes, `Créneaux réservés : ${slots.map(formatRamadanSlot).join(", ")}.`),
        },
      });
    });
  });
}

/** Refuses a request or puts it back to pending. Its reserved periods become free again. */
export async function updateRamadanRequestStatusAction(id: number, status: "pending" | "rejected") {
  return runAdminAction("updateRamadanRequestStatusAction", "Impossible de modifier cette demande.", async () => {
    if (status !== "pending" && status !== "rejected") throw new UserFacingError("Statut invalide.");

    await withCalendarLock(async (tx) => {
      const request = await findRequest(tx, id);
      await releaseReservations(tx, { requestId: id });
      await tx.ramadanRequest.update({
        where: { id },
        data: {
          status,
          adminNotes: appendTrace(
            request.adminNotes,
            status === "rejected" ? "Demande refusée." : "Demande remise en attente.",
          ),
        },
      });
    });
  });
}

/** Removes a refused request from the list. Nothing is erased: the row is only marked. */
export async function deleteRamadanRequestAction(id: number) {
  return runAdminAction("deleteRamadanRequestAction", "Impossible de supprimer cette demande.", async () => {
    if (!Number.isSafeInteger(id)) throw new UserFacingError("Demande introuvable.");
    const { count } = await prisma.ramadanRequest.updateMany({
      where: { id, status: "rejected" },
      data: { status: DELETED_STATUS },
    });
    if (count === 0) throw new UserFacingError("Seule une demande refusée peut être supprimée.");
  });
}

/** Closes periods without any request (maintenance, private event, phone booking…). */
export async function blockRamadanPeriodsAction(day: string, periodsInput: RamadanPeriod[], label: string) {
  return runAdminAction("blockRamadanPeriodsAction", "Impossible de bloquer ces périodes.", async () => {
    const periods = Array.isArray(periodsInput) ? periodsInput.filter(isRamadanPeriod) : [];
    if (!isRamadanDay(day) || periods.length === 0) {
      throw new UserFacingError("Choisissez une date et au moins une période.");
    }
    const slots = parseRamadanSlots(periods.map((period) => ({ day, period })));

    await withCalendarLock(async (tx) => {
      await assertRamadanSlotsFree(tx, slots, null);
      await tx.ramadanReservation.createMany({
        data: slots.map((slot) => ({
          ...slot,
          activeKey: slotKey(slot),
          label: typeof label === "string" ? label.trim().slice(0, 120) : "",
        })),
      });
    });
  });
}

/** Reopens one manually blocked period. Those of a request are changed from the request. */
export async function unblockRamadanPeriodAction(reservationId: number) {
  return runAdminAction("unblockRamadanPeriodAction", "Impossible de libérer cette période.", async () => {
    if (!Number.isSafeInteger(reservationId)) throw new UserFacingError("Période introuvable.");
    await withCalendarLock(async (tx) => {
      const { count } = await releaseReservations(tx, { id: reservationId, requestId: null });
      if (count === 0) throw new UserFacingError("Cette période est déjà libre ou dépend d'une demande.");
    });
  });
}
