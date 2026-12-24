import { prisma } from "@/lib/prisma";
import { parseStoredContract } from "@/lib/contracts";

// Dedicated namespaces in the existing JSON table avoid any schema migration,
// any change to bookings, and any change to the public site-settings record.
export function bookingContractKey(bookingId: number) {
  return `booking-contract:${bookingId}`;
}

export function ramadanContractKey(requestId: number) {
  return `ramadan-contract:${requestId}`;
}

async function readContract(key: string, ownerId: number) {
  const record = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
  if (!record) return null;
  const contract = parseStoredContract(record.value);
  if (contract.bookingId !== ownerId) throw new Error("Le contrat ne correspond pas à cette réservation.");
  return contract;
}

export function readBookingContract(bookingId: number) {
  return readContract(bookingContractKey(bookingId), bookingId);
}

export function readRamadanContract(requestId: number) {
  return readContract(ramadanContractKey(requestId), requestId);
}
