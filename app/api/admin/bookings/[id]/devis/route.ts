import { createElement } from "react";
import { checkAdminSession } from "@/app/actions/auth";
import { getSettingsAction } from "@/app/actions/settings";
import { InvoicePDF } from "@/components/booking/InvoicePDF";
import { prisma } from "@/lib/prisma";
import { parseRouteId, pdfResponse, readLogoDataUri, sanitizeFileName } from "@/lib/server/pdf";
import type { BookingExtras } from "@/app/actions/booking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LEGACY_EXTRA_KEYS = ["decoration", "sonorisation", "climatisation", "traiteur", "autres"] as const;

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
  if (!value) return {};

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

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const isAdmin = await checkAdminSession();
    if (!isAdmin) {
      return Response.json({ error: "Session administrateur expirée." }, { status: 401 });
    }

    const bookingId = parseRouteId((await params).id);
    if (!bookingId) {
      return Response.json({ error: "Réservation invalide." }, { status: 400 });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
    });

    if (!booking) {
      return Response.json({ error: "Réservation introuvable." }, { status: 404 });
    }

    const settings = await getSettingsAction();
    const logoSrc = await readLogoDataUri(request);
    const pdfDocument = createElement(InvoicePDF, {
      booking: {
        dossierNum: booking.dossierNum,
        date: booking.date,
        month: booking.month,
        year: booking.year,
        slot: booking.slot as "matinee" | "soiree",
        name: booking.name,
        phone: booking.phone,
        eventType: booking.eventType,
        specialNeeds: booking.specialNeeds || "",
        extras: buildBookingExtras(booking),
        totalPrice: booking.totalPrice || 0,
        advancePayment: booking.advancePayment || 0,
        remainingAmount: booking.remainingAmount || 0,
      },
      settings,
      logoSrc,
    });

    return await pdfResponse(pdfDocument, `Devis_${booking.dossierNum}_${sanitizeFileName(booking.name)}.pdf`, "attachment");
  } catch (error) {
    console.error("[Invoice PDF route error]:", error);
    return Response.json({ error: "Impossible de générer le devis PDF." }, { status: 500 });
  }
}
