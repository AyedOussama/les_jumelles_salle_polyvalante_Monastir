import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ReactElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export function parseRouteId(id: string) {
  const value = Number(id);
  return /^\d+$/.test(id) && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function sanitizeFileName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "client";
}

export async function readLogoDataUri(request: Request) {
  try {
    const logoPath = path.join(process.cwd(), "public", "logo_complet.png");
    const logo = await readFile(logoPath);
    return `data:image/png;base64,${logo.toString("base64")}`;
  } catch (error) {
    console.error("[Invoice logo read error]:", error);
    return new URL("/logo_complet.png", request.url).toString();
  }
}

export function privateError(error: string, status: number) {
  return Response.json({ error }, { status, headers: PRIVATE_HEADERS });
}

export async function pdfResponse(document: ReactElement, filename: string, disposition: "attachment" | "inline") {
  const buffer = await renderToBuffer(document as Parameters<typeof renderToBuffer>[0]);
  return new Response(new Uint8Array(buffer), {
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="${filename}"`,
    },
  });
}
