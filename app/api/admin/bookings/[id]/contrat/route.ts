import { checkAdminSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import { contractPdfResponse } from "@/lib/server/contract-pdf";
import { readBookingContract } from "@/lib/server/contracts";
import { parseRouteId, privateError } from "@/lib/server/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!await checkAdminSession()) return privateError("Session administrateur expirée.", 401);

    const bookingId = parseRouteId((await params).id);
    if (!bookingId) return privateError("Réservation invalide.", 400);

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId }, select: { dossierNum: true },
    });
    if (!booking) return privateError("Réservation introuvable.", 404);

    const contract = await readBookingContract(bookingId);
    if (!contract) return privateError("Complétez et enregistrez le contrat avant de générer son PDF.", 404);

    return await contractPdfResponse(contract.data, booking.dossierNum);
  } catch (error) {
    console.error("[Contract PDF error]:", error);
    return privateError("Impossible de générer le contrat PDF. Vos données ont été conservées.", 500);
  }
}
