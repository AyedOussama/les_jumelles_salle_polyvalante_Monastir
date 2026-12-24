import { readFile } from "node:fs/promises";
import path from "node:path";
import { createElement } from "react";
import { ContractPDF } from "@/components/booking/ContractPDF";
import type { ContractData } from "@/lib/contracts";
import { pdfResponse } from "@/lib/server/pdf";

export async function contractPdfResponse(data: ContractData, dossierNum: string) {
  const artwork = await readFile(path.join(process.cwd(), "public/contract/frame.png"));
  return pdfResponse(
    createElement(ContractPDF, { data, dossierNum, artworkSrc: `data:image/png;base64,${artwork.toString("base64")}` }),
    `Contrat_${dossierNum.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
    "inline",
  );
}
