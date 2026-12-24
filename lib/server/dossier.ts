import { UserFacingError } from "@/lib/server/errors";

/** Draws a random PREFIX-1234 number until one is free. */
export async function createDossierNumber(prefix: string, isTaken: (dossierNum: string) => Promise<boolean>) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const dossierNum = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    if (!(await isTaken(dossierNum))) return dossierNum;
  }

  throw new UserFacingError("Impossible de générer un numéro de dossier. Veuillez réessayer.");
}
