import { UserFacingError } from "@/lib/server/errors";

/**
 * Next number in order: PREFIX-0001, PREFIX-0002… "existing" counts every row ever created
 * (none is deleted from the database). Call it inside a lock, with the creation of the row.
 */
export async function getNextDossierNumber(
  prefix: string,
  existing: number,
  isTaken: (dossierNum: string) => Promise<boolean>,
) {
  for (let number = existing + 1; ; number++) {
    const dossierNum = `${prefix}-${String(number).padStart(4, "0")}`;
    if (!(await isTaken(dossierNum))) return dossierNum;
  }
}

/** Draws a random PREFIX-1234 number until one is free. */
export async function createDossierNumber(prefix: string, isTaken: (dossierNum: string) => Promise<boolean>) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const dossierNum = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    if (!(await isTaken(dossierNum))) return dossierNum;
  }

  throw new UserFacingError("Impossible de générer un numéro de dossier. Veuillez réessayer.");
}
