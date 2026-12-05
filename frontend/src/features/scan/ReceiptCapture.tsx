import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";
import { useUserId } from "@/features/auth/AuthProvider";
import { errorMessage } from "@/lib/supabase";
import { Button, ErrorText, LinkText, Muted, SectionTitle } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { pickPhoto, scanReceipt, uploadReceipt, type PhotoSource } from "./api";
import type { ReceiptDraft } from "./draft";

export interface CapturedReceipt {
  attachmentId: number;
  uri: string;
}

/**
 * An optional receipt photo for income and transfers. The photo is uploaded
 * right away (linked to the transaction when it is saved); then the scanner
 * tries to read it, and `onRead` lets the screen fill in empty fields.
 * If reading fails, the photo stays attached.
 */
export function ReceiptCapture({
  value,
  onChange,
  onRead,
}: {
  value: CapturedReceipt | null;
  onChange: (r: CapturedReceipt | null) => void;
  onRead: (draft: ReceiptDraft) => void;
}) {
  const userId = useUserId();
  const [step, setStep] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function capture(source: PhotoSource) {
    setError(null);
    setNote(null);
    let uri: string | null = null;
    try {
      uri = await pickPhoto(source);
      if (!uri) return;
      setStep("Uploading photo…");
      const attachmentId = await uploadReceipt(userId, uri);
      onChange({ attachmentId, uri });
      setStep("Reading the receipt…");
      try {
        onRead(await scanReceipt(attachmentId));
        setNote("Filled in what the scanner could read. Check it before saving.");
      } catch {
        setNote("Photo attached. The scanner could not read it, so fill in the details yourself.");
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStep(null);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle right={value ? <LinkText onPress={() => (onChange(null), setNote(null))}>Remove</LinkText> : undefined}>
        Receipt (optional)
      </SectionTitle>
      {value ? (
        <Image
          source={{ uri: value.uri }}
          style={{ width: "100%", height: 200, borderRadius: radius.md, backgroundColor: colors.soft }}
          contentFit="contain"
          accessibilityLabel="Receipt photo"
        />
      ) : (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button title="Take photo" variant="secondary" onPress={() => capture("camera")} busy={step !== null} style={{ flex: 1 }} />
          <Button title="Choose photo" variant="secondary" onPress={() => capture("library")} disabled={step !== null} style={{ flex: 1 }} />
        </View>
      )}
      {step && <Muted>{step}</Muted>}
      {note && <Muted>{note}</Muted>}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
