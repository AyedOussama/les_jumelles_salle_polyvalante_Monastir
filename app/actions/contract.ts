"use server";

import { requireAdminSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/lib/generated/prisma/client";
import { validateContractData, type ContractErrors, type StoredContract } from "@/lib/contracts";
import { bookingContractKey, readBookingContract } from "@/lib/server/contracts";
import { UserFacingError, toActionFailure } from "@/lib/server/errors";

function assertBookingId(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new UserFacingError("Réservation invalide.");
}

export async function getBookingContractAction(bookingId: number) {
  try {
    await requireAdminSession();
    assertBookingId(bookingId);
    const booking = await prisma.booking.findUnique({ where: { id: bookingId }, select: { id: true } });
    if (!booking) throw new UserFacingError("Réservation introuvable.");
    return { success: true as const, contract: await readBookingContract(bookingId) };
  } catch (error) {
    console.error("[getBookingContractAction Error]:", error);
    return toActionFailure(error, "Impossible de charger le contrat. Réessayez pour ne pas écraser un contrat existant.");
  }
}

export async function saveBookingContractAction(bookingId: number, input: unknown) {
  try {
    return await saveBookingContract(bookingId, input);
  } catch (error) {
    console.error("[saveBookingContractAction Error]:", error);
    return { ...toActionFailure(error, "Impossible d'enregistrer le contrat. Réessayez."), errors: {} as ContractErrors };
  }
}

async function saveBookingContract(bookingId: number, input: unknown) {
  await requireAdminSession();
  assertBookingId(bookingId);
  const result = validateContractData(input);
  if (!result.valid) {
    return {
      success: false as const,
      error: "Veuillez vérifier les informations du contrat.",
      errors: result.errors,
    };
  }

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: { id: true, dossierNum: true, status: true },
  });
  if (!booking) throw new UserFacingError("Réservation introuvable.");
  if (booking.status !== "confirmed") {
    throw new UserFacingError("La réservation doit être confirmée pour établir son contrat.");
  }

  const contract: StoredContract = {
    version: 1,
    bookingId,
    dossierNum: booking.dossierNum,
    data: result.data,
    savedAt: new Date().toISOString(),
  };
  const value = JSON.parse(JSON.stringify(contract)) as Prisma.InputJsonValue;
  await prisma.appSetting.upsert({
    where: { key: bookingContractKey(bookingId) },
    create: { key: bookingContractKey(bookingId), value },
    update: { value },
  });
  return { success: true as const, contract };
}
