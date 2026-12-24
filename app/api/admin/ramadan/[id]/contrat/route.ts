import { contractPdfResponse } from "@/lib/server/contract-pdf";
import { readRamadanContract } from "@/lib/server/contracts";
import { parseRouteId, privateError } from "@/lib/server/pdf";
import { findRequestWithSlots } from "@/lib/server/ramadan";
import { hasRamadanAccess } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!await hasRamadanAccess()) return privateError("Votre session a expiré. Reconnectez-vous.", 401);

    const id = parseRouteId((await params).id);
    if (!id) return privateError("Demande invalide.", 400);

    const dossier = await findRequestWithSlots(id);
    if (!dossier) return privateError("Demande introuvable.", 404);

    const contract = await readRamadanContract(id);
    if (!contract) return privateError("Complétez et enregistrez le contrat avant de générer son PDF.", 404);

    return await contractPdfResponse(contract.data, dossier.dossierNum);
  } catch (error) {
    console.error("[Ramadan contract PDF error]:", error);
    return privateError("Impossible de générer le contrat PDF. Vos données ont été conservées.", 500);
  }
}
