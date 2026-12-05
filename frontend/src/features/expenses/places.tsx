// Where an expense happened: one or more places, sent to create_expense as
// p_merchant = [{ name, address }, ...] (the database stores them in
// transaction_places, in this order).
import { Pressable, Text, TextInput, View, type StyleProp, type TextStyle } from "react-native";
import type { Json } from "@/types/database";
import { LinkText } from "@/ui/components";
import { colors } from "@/ui/theme";

export interface PlaceDraft {
  key: string;
  name: string;
  address: string;
}

const MAX_PLACES = 10; // create_expense rejects more

let seq = 0;
export function newPlace(name = "", address = ""): PlaceDraft {
  seq += 1;
  return { key: `place-${seq}`, name, address };
}

/** The places to send, blanks dropped; undefined when there are none. */
export function placesPayload(places: PlaceDraft[]): Json | undefined {
  const out = places
    .filter((p) => p.name.trim())
    .map((p) => ({ name: p.name.trim(), address: p.address.trim() || null }));
  return out.length > 0 ? out : undefined;
}

/** "Walgreens + 1 more" for headers. */
export function placesLabel(places: PlaceDraft[]): string {
  const named = places.filter((p) => p.name.trim());
  if (named.length === 0) return "";
  return named.length === 1 ? named[0].name.trim() : `${named[0].name.trim()} + ${named.length - 1} more`;
}

const input: StyleProp<TextStyle> = {
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 10,
  paddingHorizontal: 12,
  paddingVertical: 10,
  fontSize: 15,
  color: colors.text,
  backgroundColor: colors.white,
};

export function PlacesEditor({
  places,
  onChange,
  highlightFirst,
}: {
  places: PlaceDraft[];
  onChange: (places: PlaceDraft[]) => void;
  highlightFirst?: boolean;
}) {
  const update = (key: string, patch: Partial<PlaceDraft>) => onChange(places.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 13, fontWeight: "600", color: colors.muted }}>Where did you spend it?</Text>
      {places.map((p, i) => (
        <View key={p.key} style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          <View style={{ flex: 1, gap: 4 }}>
            <TextInput
              style={[input, i === 0 && highlightFirst ? { backgroundColor: colors.warningBg, borderColor: colors.warning } : undefined]}
              value={p.name}
              onChangeText={(v) => update(p.key, { name: v })}
              placeholder={i === 0 ? "Trader Joe's" : "Another place"}
              accessibilityLabel={`Place ${i + 1}`}
            />
            {(p.address !== "" || i === 0) && (
              <TextInput
                style={[input, { paddingVertical: 6, fontSize: 13 }]}
                value={p.address}
                onChangeText={(v) => update(p.key, { address: v })}
                placeholder="Address (optional)"
                accessibilityLabel={`Address of place ${i + 1}`}
              />
            )}
          </View>
          {places.length > 1 && (
            <Pressable onPress={() => onChange(places.filter((x) => x.key !== p.key))} hitSlop={8} accessibilityLabel={`Remove place ${i + 1}`}>
              <Text style={{ color: colors.muted, fontSize: 20, paddingHorizontal: 4 }}>×</Text>
            </Pressable>
          )}
        </View>
      ))}
      {places.length < MAX_PLACES && <LinkText onPress={() => onChange([...places, newPlace()])}>+ Add another place</LinkText>}
    </View>
  );
}
