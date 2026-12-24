import { createElement } from "react";
import { InvoicePDF } from "@/components/booking/InvoicePDF";
import { getFrenchLabel } from "@/lib/ramadan";
import { parseRouteId, pdfResponse, privateError, readLogoDataUri, sanitizeFileName } from "@/lib/server/pdf";
import { findRequestWithSlots } from "@/lib/server/ramadan";
import { hasRamadanAccess } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!await hasRamadanAccess()) return privateError("Votre session a expiré. Reconnectez-vous.", 401);

    const id = parseRouteId((await params).id);
    if (!id) return privateError("Demande invalide.", 400);

    const dossier = await findRequestWithSlots(id);
    if (!dossier) return privateError("Demande introuvable.", 404);
    if (dossier.totalPrice <= 0) return privateError("Indiquez d'abord le prix dans la fiche de la demande.", 409);

    const document = createElement(InvoicePDF, {
      booking: {
        dossierNum: dossier.dossierNum,
        ramadanSlots: dossier.slots,
        name: dossier.person,
        organization: dossier.organization,
        phone: dossier.phone,
        eventType: getFrenchLabel(dossier.eventType),
        specialNeeds: dossier.technicalNeeds,
        totalPrice: dossier.totalPrice,
        advancePayment: dossier.advancePayment,
        remainingAmount: dossier.remainingAmount,
      },
      logoSrc: await readLogoDataUri(request),
    });

    return await pdfResponse(document, `Devis_Ramadan_2027_${dossier.dossierNum}_${sanitizeFileName(dossier.organization)}.pdf`, "attachment");
  } catch (error) {
    console.error("[Ramadan invoice PDF error]:", error);
    return privateError("Impossible de générer le devis PDF.", 500);
  }
}
