import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useUserId } from "@/features/auth/AuthProvider";
import { errorMessage } from "@/lib/supabase";
import { Button, Card, ErrorText, Muted, Screen } from "@/ui/components";
import { colors } from "@/ui/theme";
import { pickPhoto, scanReceipt, uploadReceipt, type PhotoSource } from "./api";
import { draftFromScan, emptyDraft, newKey, useDraft } from "./draft";

export default function ScanStartScreen() {
  const userId = useUserId();
  const { date } = useLocalSearchParams<{ date?: string }>();
  const { setDraft } = useDraft();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedAttachment, setFailedAttachment] = useState<number | null>(null);

  async function scan(source: PhotoSource) {
    setError(null);
    setFailedAttachment(null);
    let attachmentId: number | null = null;
    try {
      const uri = await pickPhoto(source);
      if (!uri) return;
      setStep("Uploading photo…");
      attachmentId = await uploadReceipt(userId, uri);
      setStep("Reading the receipt…");
      const result = await scanReceipt(attachmentId);
      setDraft(draftFromScan(attachmentId, result));
      router.push("/scan/review");
    } catch (e) {
      setError(errorMessage(e));
      setFailedAttachment(attachmentId);
    } finally {
      setStep(null);
    }
  }

  function manual(keepPhoto: boolean) {
    const d = emptyDraft(date ?? undefined);
    d.attachmentId = keepPhoto ? failedAttachment : null;
    d.items = [{ key: newKey(), name: "", qty: "1", price: "", confidence: null, mode: "all", some: [] }];
    setDraft(d);
    router.push("/scan/review");
  }

  return (
    <Screen title="Scan receipt" back>
      <Card style={{ backgroundColor: colors.soft, borderColor: colors.soft }}>
        <Muted>
          Take a clear photo of the whole receipt. The scanner fills in the store, date, items and totals, and you check them before
          anything is saved.
        </Muted>
      </Card>
      <Button title="Take photo" onPress={() => scan("camera")} busy={step !== null} />
      <Button title="Choose from photos" variant="secondary" onPress={() => scan("library")} disabled={step !== null} />
      {step && <Muted style={{ textAlign: "center" }}>{step}</Muted>}
      <ErrorText>{error}</ErrorText>
      {failedAttachment !== null && <Button title="Enter items by hand (keep the photo)" variant="secondary" onPress={() => manual(true)} />}
      <Button title="Enter items by hand" variant="secondary" onPress={() => manual(false)} disabled={step !== null} />
    </Screen>
  );
}
