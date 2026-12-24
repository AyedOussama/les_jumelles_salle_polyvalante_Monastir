import { Resend } from "resend";
import { formatRamadanSlot, type RamadanRequestInput } from "@/lib/ramadan";
import { NOTIFICATION_TO, escapeHtml, getPublicSiteUrl, getResendConfig } from "@/lib/email/booking-notification";

export async function sendRamadanNotificationEmail(dossierNum: string, request: RamadanRequestInput) {
  const resendConfig = getResendConfig();

  if (!resendConfig) {
    console.warn("[Ramadan email skipped]: RESEND_API_KEY is not configured.");
    return;
  }

  const rows: [string, string][] = [
    ["Dossier", dossierNum],
    ["Organisme", `${request.organization} (${request.organizationType})`],
    ["Contact", request.person],
    ["Téléphone", request.phone],
    ["E-mail", request.email],
    ["Page", request.social],
    ["Événement", request.eventType],
    ["Créneaux demandés", request.slots.map(formatRamadanSlot).join("\n")],
    ["Horaire souhaité", request.preferredTime],
    ["Spectateurs", request.audience ? String(request.audience) : ""],
    ["Durée et besoins techniques", request.technicalNeeds],
  ];
  const filledRows = rows.filter(([, value]) => value);
  const siteUrl = getPublicSiteUrl();
  const adminUrl = siteUrl ? `${siteUrl}/admin-ramadan-2027` : "";

  const { error } = await new Resend(resendConfig.apiKey).emails.send({
    from: resendConfig.from,
    to: [NOTIFICATION_TO],
    subject: `Ramadan 2027 : demande ${dossierNum} - ${request.organization}`,
    text: [
      "Nouvelle demande pour la programmation Ramadan 2027",
      "",
      ...filledRows.map(([label, value]) => `${label}: ${value}`),
      ...(adminUrl ? ["", `Traiter la demande: ${adminUrl}`] : []),
    ].join("\n"),
    html: `
      <div style="background:#f7f8fa;padding:28px 12px;font-family:Arial,Helvetica,sans-serif;color:#243447;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:auto;background:#fff;border:1px solid #e7e8ec;border-radius:17px;">
          <tr><td style="padding:24px 28px;border-bottom:3px solid #b77b91;">
            <div style="color:#b77b91;font-size:13px;font-weight:700;">Programmation Ramadan 2027</div>
            <h1 style="margin:6px 0 0;color:#174b78;font-size:22px;">Nouvelle demande ${escapeHtml(dossierNum)}</h1>
          </td></tr>
          <tr><td style="padding:12px 28px 24px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:14px;line-height:1.6;">
              ${filledRows.map(([label, value]) => `
                <tr>
                  <td style="padding:8px 12px 8px 0;color:#6f7b88;vertical-align:top;width:38%;">${escapeHtml(label)}</td>
                  <td style="padding:8px 0;font-weight:700;vertical-align:top;">${escapeHtml(value).replaceAll("\n", "<br>")}</td>
                </tr>`).join("")}
            </table>
            ${adminUrl ? `<p style="margin:20px 0 0;"><a href="${escapeHtml(adminUrl)}" style="display:inline-block;background:#174b78;color:#fff;text-decoration:none;border-radius:10px;padding:13px 18px;font-size:14px;font-weight:700;">Traiter la demande</a></p>` : ""}
          </td></tr>
        </table>
      </div>`,
  });

  if (error) {
    throw new Error(`Resend a refusé l'envoi: ${error.message}`);
  }
}
