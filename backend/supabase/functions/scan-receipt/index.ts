// scan-receipt: Storage -> OCR.space -> attachments.ocr_raw + a draft receipt.
//
// POST { "attachment_id": 123, "reparse": false }
// with the signed-in user's JWT.
//
// 1. Loads the attachment with the user's RLS-scoped client, which proves the
//    caller uploaded it.
// 2. Downloads the photo from the private `receipts` bucket.
// 3. Sends it to OCR.space and stores the full response in attachments.ocr_raw.
// 4. Parses the text into a draft (merchant, date, items, totals, confidences)
//    and returns it. Nothing is written to transactions until the user saves.
//
// With "reparse": true and an existing ocr_raw, step 3 is skipped: the stored
// raw JSON is parsed again, so parser fixes need no new OCR calls.

import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { parseReceipt } from "./parse.ts";

const OCR_SPACE_URL = Deno.env.get("OCR_SPACE_URL") ?? "https://api.ocr.space/parse/image";
const OCR_SPACE_MAX_BYTES = Number(Deno.env.get("OCR_SPACE_MAX_BYTES") ?? 1024 * 1024); // free tier: 1 MB

interface OcrSpaceResponse {
  ParsedResults?: { ParsedText?: string; FileParseExitCode?: number; ErrorMessage?: string }[];
  OCRExitCode?: number;
  IsErroredOnProcessing?: boolean;
  ErrorMessage?: string | string[];
}

function errorResponse(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}

function ocrText(raw: OcrSpaceResponse): string {
  return (raw.ParsedResults ?? []).map((r) => r.ParsedText ?? "").join("\n");
}

async function callOcrSpace(image: Blob, filename: string, apiKey: string): Promise<OcrSpaceResponse> {
  const form = new FormData();
  form.append("file", image, filename);
  form.append("language", "eng");
  form.append("isTable", "true"); // keep each receipt line on one text line
  form.append("OCREngine", "2"); // engine 2 reads receipts and numbers better
  form.append("scale", "true");
  form.append("detectOrientation", "true");
  const res = await fetch(OCR_SPACE_URL, {
    method: "POST",
    headers: { apikey: apiKey },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`OCR.space returned HTTP ${res.status}`);
  return await res.json() as OcrSpaceResponse;
}

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") return errorResponse(405, "use POST");

    let body: { attachment_id?: unknown; reparse?: unknown };
    try {
      body = await req.json();
    } catch {
      return errorResponse(400, "body must be JSON");
    }
    const attachmentId = Number(body.attachment_id);
    if (!Number.isSafeInteger(attachmentId) || attachmentId <= 0) {
      return errorResponse(400, "attachment_id must be a positive integer");
    }
    const userId = ctx.userClaims?.id;
    if (!userId) return errorResponse(401, "not signed in");

    // 1. RLS-scoped read: only the uploader's own attachment is visible here.
    const { data: attachment, error: readError } = await ctx.supabase
      .from("attachments")
      .select("attachment_id, uploaded_by, storage_path, ocr_status, ocr_raw, transaction_id")
      .eq("attachment_id", attachmentId)
      .eq("uploaded_by", userId)
      .maybeSingle();
    if (readError) return errorResponse(500, readError.message);
    if (!attachment) return errorResponse(404, "attachment not found");

    let raw = attachment.ocr_raw as OcrSpaceResponse | null;

    if (!(body.reparse === true && raw)) {
      const apiKey = Deno.env.get("OCR_SPACE_API_KEY");
      if (!apiKey) return errorResponse(500, "OCR_SPACE_API_KEY is not set");

      // 2. Download the photo as the user (the storage policy checks the folder).
      const { data: image, error: dlError } = await ctx.supabase.storage
        .from("receipts")
        .download(attachment.storage_path);
      if (dlError || !image) return errorResponse(404, "receipt photo not found in storage");
      if (image.size > OCR_SPACE_MAX_BYTES) {
        return errorResponse(413, `photo is ${image.size} bytes; resize it under ${OCR_SPACE_MAX_BYTES} bytes`);
      }

      // The client cannot write OCR results, so the admin client records them,
      // only ever for the attachment the user's own client just proved they own.
      await ctx.supabaseAdmin.from("attachments")
        .update({ ocr_status: "pending", ocr_error: null })
        .eq("attachment_id", attachmentId);

      // 3. OCR
      try {
        raw = await callOcrSpace(image, attachment.storage_path.split("/").pop() ?? "receipt.jpg", apiKey);
        if (raw.IsErroredOnProcessing || (raw.OCRExitCode ?? 0) > 2) {
          const msg = [raw.ErrorMessage].flat().filter(Boolean).join("; ") || "OCR failed";
          throw new Error(msg);
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await ctx.supabaseAdmin.from("attachments")
          .update({ ocr_status: "failed", ocr_error: message.slice(0, 500), ocr_raw: raw ?? null })
          .eq("attachment_id", attachmentId);
        return errorResponse(502, `OCR failed: ${message}`);
      }

      const { error: saveError } = await ctx.supabaseAdmin.from("attachments")
        .update({ ocr_status: "done", ocr_raw: raw, ocr_error: null })
        .eq("attachment_id", attachmentId);
      if (saveError) return errorResponse(500, saveError.message);
    }

    // 4. Parse into a draft for the review table.
    const draft = parseReceipt(ocrText(raw!));
    return Response.json({ attachment_id: attachmentId, draft });
  }),
};
