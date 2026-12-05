import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";
import { useUserId } from "@/features/auth/AuthProvider";
import { errorMessage } from "@/lib/supabase";
import { Button, ErrorText, Muted, SectionTitle } from "@/ui/components";
import { colors, radius } from "@/ui/theme";
import { pickPhoto, uploadReceipt, type PhotoSource } from "./api";
import { useDraft } from "./draft";

/**
 * The receipt photo of the expense being reviewed. A scanned photo is shown
 * here; without one (items entered by hand) the user can take or choose one.
 * Either way it is uploaded now and linked to the expense when it is saved.
 */
export function ReceiptPhoto() {
  const userId = useUserId();
  const { draft, setDraft } = useDraft();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function attach(source: PhotoSource) {
    setError(null);
    try {
      const uri = await pickPhoto(source);
      if (!uri) return;
      setBusy(true);
      const attachmentId = await uploadReceipt(userId, uri);
      setDraft((d) => ({ ...d, attachmentId, photoUri: uri }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle>Receipt photo</SectionTitle>
      {draft.photoUri ? (
        <>
          <Image
            source={{ uri: draft.photoUri }}
            style={{ width: "100%", height: 220, borderRadius: radius.md, backgroundColor: colors.soft }}
            contentFit="contain"
            accessibilityLabel="Receipt photo"
          />
          <Muted>Saved with this expense.</Muted>
        </>
      ) : draft.attachmentId !== null ? (
        <Muted>A receipt photo is attached and will be saved with this expense.</Muted>
      ) : (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button title="Take photo" variant="secondary" onPress={() => attach("camera")} busy={busy} style={{ flex: 1 }} />
          <Button title="Choose photo" variant="secondary" onPress={() => attach("library")} disabled={busy} style={{ flex: 1 }} />
        </View>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
