"use server";

import { requireAdminSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/lib/generated/prisma/client";
import {
  validateContractData,
  withContractSlots,
  type ContractData,
  type ContractErrors,
  type StoredContract,
} from "@/lib/contracts";
import {
  bookingContractKey,
  ramadanContractKey,
  readBookingContract,
  readRamadanContract,
} from "@/lib/server/contracts";
import { isRamadanAdvancePaid } from "@/lib/ramadan";
import { UserFacingError, toActionFailure } from "@/lib/server/errors";
import { findRequestWithSlots } from "@/lib/server/ramadan";
import { requireRamadanAccess } from "@/lib/server/session";

function assertId(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new UserFacingError("Réservation invalide.");
}

function toLoadFailure(name: string, error: unknown) {
  console.error(`[${name} Error]:`, error);
  return toActionFailure(error, "Impossible de charger le contrat. Réessayez pour ne pas écraser un contrat existant.");
}

function toSaveFailure(name: string, error: unknown) {
  console.error(`[${name} Error]:`, error);
  return { ...toActionFailure(error, "Impossible d'enregistrer le contrat. Réessayez."), errors: {} as ContractErrors };
}

async function writeContract(key: string, owner: { id: number; dossierNum: string }, data: ContractData) {
  const contract: StoredContract = {
    version: 1,
    bookingId: owner.id,
    dossierNum: owner.dossierNum,
    data,
    savedAt: new Date().toISOString(),
  };
  const value = JSON.parse(JSON.stringify(contract)) as Prisma.InputJsonValue;
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  return { success: true as const, contract };
}

function toInvalidContract(errors: ContractErrors) {
  return { success: false as const, error: "Veuillez vérifier les informations du contrat.", errors };
}

export async function getBookingContractAction(bookingId: number) {
  try {
    await requireAdminSession();
    assertId(bookingId);
    const booking = await prisma.booking.findUnique({ where: { id: bookingId }, select: { id: true } });
    if (!booking) throw new UserFacingError("Réservation introuvable.");
    return { success: true as const, contract: await readBookingContract(bookingId) };
  } catch (error) {
    return toLoadFailure("getBookingContractAction", error);
  }
}

export async function saveBookingContractAction(bookingId: number, input: unknown) {
  try {
    await requireAdminSession();
    assertId(bookingId);
    const result = validateContractData(input);
    if (!result.valid) return toInvalidContract(result.errors);

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, dossierNum: true, status: true },
    });
    if (!booking) throw new UserFacingError("Réservation introuvable.");
    if (booking.status !== "confirmed") {
      throw new UserFacingError("La réservation doit être confirmée pour établir son contrat.");
    }
    return await writeContract(bookingContractKey(bookingId), booking, result.data);
  } catch (error) {
    return toSaveFailure("saveBookingContractAction", error);
  }
}

export async function getRamadanContractAction(requestId: number) {
  try {
    await requireRamadanAccess();
    assertId(requestId);
    if (!await findRequestWithSlots(requestId)) throw new UserFacingError("Demande introuvable.");
    return { success: true as const, contract: await readRamadanContract(requestId) };
  } catch (error) {
    return toLoadFailure("getRamadanContractAction", error);
  }
}

export async function saveRamadanContractAction(requestId: number, input: unknown) {
  try {
    await requireRamadanAccess();
    assertId(requestId);
    const result = validateContractData(input);
    if (!result.valid) return toInvalidContract(result.errors);

    const request = await findRequestWithSlots(requestId);
    if (!request) throw new UserFacingError("Demande introuvable.");
    if (!isRamadanAdvancePaid(request.status)) {
      throw new UserFacingError("La demande doit être confirmée pour établir son contrat.");
    }
    return await writeContract(ramadanContractKey(requestId), request, withContractSlots(result.data, request.slots));
  } catch (error) {
    return toSaveFailure("saveRamadanContractAction", error);
  }
}
