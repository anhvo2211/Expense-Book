import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useUserId } from "@/features/auth/AuthProvider";
import { errorMessage } from "@/lib/supabase";
import { Button, Card, ErrorText, Muted, Screen } from "@/ui/components";
import { colors } from "@/ui/theme";
import { pickPhoto, scanReceipt, uploadReceipt, type PhotoSource } from "./api";
import { draftFromScan, emptyDraft, blankItem, useDraft } from "./draft";

export default function ScanStartScreen() {
  const userId = useUserId();
  const { date } = useLocalSearchParams<{ date?: string }>();
  const { setDraft } = useDraft();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ attachmentId: number; uri: string } | null>(null); // uploaded, but OCR failed

  async function scan(source: PhotoSource) {
    setError(null);
    setFailed(null);
    let attachmentId: number | null = null;
    let uri: string | null = null;
    try {
      uri = await pickPhoto(source);
      if (!uri) return;
      setStep("Uploading photo…");
      attachmentId = await uploadReceipt(userId, uri);
      setStep("Reading the receipt…");
      const result = await scanReceipt(attachmentId);
      setDraft(draftFromScan(attachmentId, uri, result, date ?? undefined));
      router.push("/scan/review");
    } catch (e) {
      setError(errorMessage(e));
      if (attachmentId !== null && uri) setFailed({ attachmentId, uri });
    } finally {
      setStep(null);
    }
  }

  function manual(keepPhoto: boolean) {
    const d = emptyDraft(date ?? undefined);
    d.attachmentId = keepPhoto && failed ? failed.attachmentId : null;
    d.photoUri = keepPhoto && failed ? failed.uri : null;
    d.items = [blankItem()];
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
      {failed !== null && <Button title="Enter items by hand (keep the photo)" variant="secondary" onPress={() => manual(true)} />}
      <Button title="Enter items by hand" variant="secondary" onPress={() => manual(false)} disabled={step !== null} />
    </Screen>
  );
}
