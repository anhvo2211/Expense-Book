import { Tabs } from "expo-router";
import { Text, type ColorValue } from "react-native";
import { colors } from "@/ui/theme";

// Insights (analytics) comes later, built on the star schema.
const icon = (glyph: string) =>
  function TabIcon({ color }: { color: ColorValue }) {
    return <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;
  };

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted }}>
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("⌂") }} />
      <Tabs.Screen name="calendar" options={{ title: "Calendar", tabBarIcon: icon("▦") }} />
      <Tabs.Screen name="accounts" options={{ title: "Accounts", tabBarIcon: icon("▤") }} />
      <Tabs.Screen name="balances" options={{ title: "Owe/Owed", tabBarIcon: icon("⇄") }} />
    </Tabs>
  );
}
