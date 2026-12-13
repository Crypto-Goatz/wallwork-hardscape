import { requireAdmin } from "@/lib/admin-session";
import { NextRequest, NextResponse } from "next/server";
import {
  getSheetData,
  updateSheetRow,
  appendSheetRow,
  deleteSheetRow,
} from "@/lib/google/sheets";
import { createContact, addContactNote, sendContactEmail } from "@/lib/crm";
import { trackConversion } from "@/lib/cro9";
import { getSiteConfigFromSheet } from "@/lib/google/sheets";
import type { SheetName } from "@/config/sheets-schema";

const VALID_SHEETS: SheetName[] = [
  "services",
  "portfolio",
  "testimonials",
  "blog",
  "team",
  "faqs",
  "seo",
  "site_config",
  "custom_apps",
];

/**
 * GET /api/content?sheet=services
 * Read all rows from a sheet
 */
export async function GET(req: NextRequest) {
  const sheet = req.nextUrl.searchParams.get("sheet") as SheetName | null;

  if (!sheet || !VALID_SHEETS.includes(sheet)) {
    return NextResponse.json(
      { error: `Invalid sheet. Valid: ${VALID_SHEETS.join(", ")}` },
      { status: 400 }
    );
  }

  try {
    const data = await getSheetData(sheet);
    return NextResponse.json({ data });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/content
 * Create a new row or handle contact submissions
 */
export async function POST(req: NextRequest) {
  const body = await req.json();

  // The public contact form posts here; every other write is the admin's.
  if (body?.type !== "contact_submission") {
    const denied = await requireAdmin(req);
    if (denied) return denied;
  }

  // Handle contact form submissions
  if (body.type === "contact_submission") {
    try {
      // ────────────────────────────────────────────────────────────────────
      // Auth: PIT (env) takes precedence, sheet OAuth is the fallback.
      // PIT path is preferred — no token refresh, easier ops.
      //
      // Required env vars on Vercel (type: plain):
      //   CRM_PIT_TOKEN      = pit-xxxxxxxx... (location-scoped PIT)
      //   CRM_LOCATION_ID    = 7zuYOTo6lCKTXW5K5BLJ
      // Optional:
      //   CRM_FROM_EMAIL     = noreply@wallworkshardscape.com
      // ────────────────────────────────────────────────────────────────────
      let accessToken = process.env.CRM_PIT_TOKEN || "";
      let locationId = process.env.CRM_LOCATION_ID || "";

      if (!accessToken || !locationId) {
        const siteConfig: Record<string, string> = await getSiteConfigFromSheet().catch(() => ({}));
        accessToken = accessToken || siteConfig["crm_access_token"] || "";
        locationId = locationId || siteConfig["crm_location_id"] || "";
      }

      if (!accessToken || !locationId) {
        console.error("[contact_submission] CRM not configured (no PIT and no sheet OAuth)");
        return NextResponse.json(
          { error: "CRM not configured" },
          { status: 500 },
        );
      }

      // 1. Create the contact
      const { id: contactId } = await createContact(accessToken, locationId, {
        firstName: body.firstName,
        lastName: body.lastName,
        email: body.email,
        phone: body.phone,
        source: "Website Contact Form",
        tags: ["website-lead", "contact-form"],
      });

      // 2. Attach the user's message as a note so it's preserved on the
      //    contact record (the contact endpoint has no free-text field).
      if (body.message) {
        await addContactNote(
          accessToken,
          contactId,
          `Website contact form message:\n\n${body.message}`,
        );
      }

      // 3. Send the thank-you email through the CRM's configured sender so
      //    Wall Works can edit it later in their CRM if they want.
      if (body.email) {
        const firstName = body.firstName || "there";
        const fromEmail = process.env.CRM_FROM_EMAIL || undefined;
        await sendContactEmail(accessToken, contactId, {
          subject: "Thanks for reaching out to Wall Works Hardscape",
          html: thankYouHtml(firstName),
          from: fromEmail,
        });
      }

      // 4. Track conversion
      await trackConversion({
        name: "contact_form_submission",
        metadata: { email: body.email || "" },
      });

      return NextResponse.json({ success: true, contactId });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error("[contact_submission] failed:", message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  // Handle sheet row creation
  const { sheet, data } = body;

  if (!sheet || !VALID_SHEETS.includes(sheet)) {
    return NextResponse.json({ error: "Invalid sheet" }, { status: 400 });
  }

  try {
    await appendSheetRow(sheet, data);
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * PUT /api/content
 * Update an existing sheet row
 */
export async function PUT(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  const { sheet, rowIndex, data } = await req.json();

  if (!sheet || !VALID_SHEETS.includes(sheet)) {
    return NextResponse.json({ error: "Invalid sheet" }, { status: 400 });
  }

  if (typeof rowIndex !== "number") {
    return NextResponse.json({ error: "rowIndex required" }, { status: 400 });
  }

  try {
    await updateSheetRow(sheet, rowIndex, data);
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/content?sheet=services&rowIndex=0
 * Delete a sheet row
 */
export async function DELETE(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  const sheet = req.nextUrl.searchParams.get("sheet") as SheetName | null;
  const rowIndex = parseInt(
    req.nextUrl.searchParams.get("rowIndex") || "",
    10
  );

  if (!sheet || !VALID_SHEETS.includes(sheet)) {
    return NextResponse.json({ error: "Invalid sheet" }, { status: 400 });
  }

  if (isNaN(rowIndex)) {
    return NextResponse.json({ error: "rowIndex required" }, { status: 400 });
  }

  try {
    await deleteSheetRow(sheet, rowIndex);
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// ============================================================
// Thank-you email body — kept inline so the whole contact-form
// pipeline lives in one file. Edit in CRM later for non-dev updates.
// ============================================================
function thankYouHtml(firstName: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Thanks for reaching out to Wall Works Hardscape</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif;color:#1a1a1a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f4f4f4;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.06);">
          <!-- Header -->
          <tr>
            <td style="background:#111111;padding:32px 32px 24px;text-align:left;">
              <div style="color:#ffffff;font-size:13px;font-weight:600;letter-spacing:2px;text-transform:uppercase;">
                Wall Works Hardscape
              </div>
              <div style="color:#9ca3af;font-size:12px;margin-top:4px;">
                Pittsburgh, PA
              </div>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:40px 32px 32px;">
              <h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;font-weight:700;color:#111111;">
                Thanks for reaching out, ${escapeHtml(firstName)}.
              </h1>
              <p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#374151;">
                We got your message and one of our team members will be in touch
                shortly &mdash; usually within one business day, often sooner.
              </p>
              <p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#374151;">
                In the meantime, if your project is time-sensitive or you just
                want to talk it through, give us a call:
              </p>
              <p style="margin:24px 0;text-align:center;">
                <a href="tel:+14122358658" style="display:inline-block;background:#dc2626;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-size:16px;font-weight:600;">
                  Call (412) 235-8658
                </a>
              </p>
              <p style="margin:32px 0 0;font-size:14px;line-height:1.6;color:#6b7280;">
                Talk soon,<br />
                <strong style="color:#1a1a1a;">The Wall Works Hardscape Team</strong>
              </p>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;background:#fafafa;border-top:1px solid #eeeeee;text-align:center;">
              <p style="margin:0;font-size:12px;color:#9ca3af;">
                <a href="https://www.wallworkshardscape.com" style="color:#9ca3af;text-decoration:none;">wallworkshardscape.com</a>
                &nbsp;&middot;&nbsp;
                <a href="tel:+14122358658" style="color:#9ca3af;text-decoration:none;">(412) 235-8658</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
