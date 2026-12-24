import {
  getBookingContractAction,
  getRamadanContractAction,
  saveBookingContractAction,
  saveRamadanContractAction,
} from "@/app/actions/contract";
import type { Booking } from "@/lib/context/BookingContext";
import { createContractDraft, createRamadanContractDraft, type ContractData } from "@/lib/contracts";
import type { RamadanRequest, RamadanSlot } from "@/lib/ramadan";

/** Whose contract the window edits: a main booking or a Ramadan request. */
export interface ContractSource {
  id: number;
  dossierNum: string;
  draft: ContractData;
  load: () => ReturnType<typeof getBookingContractAction>;
  save: (data: ContractData) => ReturnType<typeof saveBookingContractAction>;
  pdfUrl: string;
  /** Current dates of a Ramadan request. They always replace those of the saved contract. */
  slots?: RamadanSlot[];
}

export function bookingContractSource(booking: Booking, ownerPhone?: string): ContractSource {
  return {
    id: booking.id,
    dossierNum: booking.dossierNum,
    draft: createContractDraft(booking, ownerPhone),
    load: () => getBookingContractAction(booking.id),
    save: (data) => saveBookingContractAction(booking.id, data),
    pdfUrl: `/api/admin/bookings/${booking.id}/contrat`,
  };
}

export function ramadanContractSource(request: RamadanRequest, slots: RamadanSlot[], ownerPhone?: string): ContractSource {
  return {
    id: request.id,
    dossierNum: request.dossierNum,
    draft: createRamadanContractDraft(request, slots, ownerPhone),
    load: () => getRamadanContractAction(request.id),
    save: (data) => saveRamadanContractAction(request.id, data),
    pdfUrl: `/api/admin/ramadan/${request.id}/contrat`,
    slots,
  };
}
