import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/features/auth/AuthProvider";
import { ScanDraftProvider } from "@/features/scan/draft";

function RootStack() {
  const { session, loading, needsSetup } = useAuth();
  if (loading || (session && needsSetup === null)) return null;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={!!session && needsSetup === true}>
        <Stack.Screen name="setup" />
      </Stack.Protected>
      <Stack.Protected guard={!!session && needsSetup === false}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="add-account" options={{ presentation: "modal" }} />
        <Stack.Screen name="transfer" options={{ presentation: "modal" }} />
        <Stack.Screen name="income" options={{ presentation: "modal" }} />
        <Stack.Screen name="places" />
        <Stack.Screen name="friends" />
        <Stack.Screen name="categories" />
        <Stack.Screen name="expense/new" options={{ presentation: "modal" }} />
        <Stack.Screen name="expense/[id]" />
        <Stack.Screen name="person/[id]" />
        <Stack.Screen name="scan/index" />
        <Stack.Screen name="scan/review" />
        <Stack.Screen name="scan/share" />
        <Stack.Screen name="scan/overview" />
      </Stack.Protected>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <ScanDraftProvider>
          <StatusBar style="dark" />
          <RootStack />
        </ScanDraftProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
