import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import { SaveFormat, ImageManipulator } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";
import { supabase } from "@/lib/supabase";
import type { ReceiptDraft } from "./draft";

/** OCR.space's free tier rejects files over 1 MB; a 1280px JPEG at 0.6 is well under. */
const MAX_WIDTH = 1280;
const JPEG_QUALITY = 0.6;

export type PhotoSource = "camera" | "library";

/** Ask for permission and let the user take or pick a photo. Returns a local URI or null. */
export async function pickPhoto(source: PhotoSource): Promise<string | null> {
  const perm =
    source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === "camera" ? "Camera permission is needed to scan." : "Photo library permission is needed.");
  const result =
    source === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
  if (result.canceled) return null;
  return result.assets[0].uri;
}

async function shrink(uri: string): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  context.resize({ width: MAX_WIDTH }); // height omitted (not null): keeps the aspect ratio on native and web
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
  return saved.uri;
}

/**
 * Upload a receipt photo to receipts/{user_id}/{uuid}.jpg and record it as an
 * unlinked attachment (linked to the expense when create_expense saves it).
 */
export async function uploadReceipt(userId: string, localUri: string): Promise<number> {
  const jpegUri = await shrink(localUri);
  // expo-file-system has no web implementation; there the URI is a blob: or data: URL.
  const bytes = Platform.OS === "web" ? await (await fetch(jpegUri)).arrayBuffer() : await new File(jpegUri).arrayBuffer();
  const path = `${userId}/${Crypto.randomUUID()}.jpg`;

  const { error: uploadError } = await supabase.storage.from("receipts").upload(path, bytes, { contentType: "image/jpeg" });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from("attachments")
    .insert({ uploaded_by: userId, storage_path: path, kind: "receipt", ocr_status: "pending" })
    .select("attachment_id")
    .single();
  if (error) throw error;
  return data.attachment_id;
}

/** Run OCR on an uploaded attachment through the scan-receipt Edge Function. */
export async function scanReceipt(attachmentId: number): Promise<ReceiptDraft> {
  const { data, error } = await supabase.functions.invoke<{ attachment_id: number; draft: ReceiptDraft }>("scan-receipt", {
    body: { attachment_id: attachmentId },
  });
  if (error) {
    // FunctionsHttpError carries the function's JSON body in `context`
    const ctx = (error as { context?: Response }).context;
    const body = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
    throw new Error(body?.error ?? error.message);
  }
  if (!data) throw new Error("The scanner returned nothing.");
  return data.draft;
}

/** Short-lived URLs to show private receipt photos: one request for all of them. */
export async function receiptUrls(storagePaths: string[]): Promise<string[]> {
  if (storagePaths.length === 0) return [];
  const { data } = await supabase.storage.from("receipts").createSignedUrls(storagePaths, 600);
  return (data ?? []).map((d) => d.signedUrl).filter((u): u is string => !!u);
}
