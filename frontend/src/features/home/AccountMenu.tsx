import { router, type Href } from "expo-router";
import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { Avatar, ListRow, Muted } from "@/ui/components";
import { colors, radius } from "@/ui/theme";

const LINKS: { title: string; subtitle: string; href: Href }[] = [
  { title: "Places", subtitle: "Restaurants and stores you have spent at", href: "/places" },
  { title: "Categories", subtitle: "Your spending categories", href: "/categories" },
  { title: "Friends", subtitle: "People you split bills with", href: "/friends" },
  { title: "Transfer between accounts", subtitle: "Move money or pay a card bill", href: "/transfer" },
];

/** The menu behind the avatar on Home: who is signed in, shortcuts, and Log out. */
export function AccountMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { profile, session } = useAuth();
  const insets = useSafeAreaInsets();
  const email = profile?.email ?? session?.user.email ?? "";

  function go(href: Href) {
    onClose();
    router.push(href);
  }

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(15, 39, 66, 0.35)" }} onPress={onClose} accessibilityLabel="Close menu" />
      <View
        style={{
          position: "absolute",
          top: insets.top + 8,
          right: 12,
          left: 12,
          backgroundColor: colors.white,
          borderRadius: radius.lg,
          padding: 16,
          gap: 4,
          shadowColor: "#000",
          shadowOpacity: 0.15,
          shadowRadius: 12,
          elevation: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 8 }}>
          <Avatar name={profile?.display_name ?? "?"} size={44} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17, fontWeight: "700", color: colors.text }}>{profile?.display_name ?? ""}</Text>
            <Muted>Signed in as {email}</Muted>
          </View>
        </View>
        {LINKS.map((l) => (
          <ListRow key={l.title} title={l.title} subtitle={l.subtitle} onPress={() => go(l.href)} />
        ))}
        <ListRow
          title="Log out"
          subtitle={email}
          rightColor={colors.danger}
          onPress={() => {
            onClose();
            supabase.auth.signOut();
          }}
          last
        />
      </View>
    </Modal>
  );
}
