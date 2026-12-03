import { useState } from "react";
import { Text, View } from "react-native";
import { errorMessage, supabase } from "@/lib/supabase";
import { Big, Button, ErrorText, Field, Muted, Screen, Segmented } from "@/ui/components";
import { colors } from "@/ui/theme";

export default function SignInScreen() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: name.trim() || undefined } },
        });
        if (error) throw error;
        if (!data.session) setInfo("Check your email to confirm your account, then sign in.");
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={{ gap: 6, marginTop: 40 }}>
        <Big>Expense Book</Big>
        <Muted>Track spending, scan receipts and split bills with friends.</Muted>
      </View>
      <Segmented
        options={[
          { value: "signin", label: "Sign in" },
          { value: "signup", label: "Create account" },
        ]}
        value={mode}
        onChange={setMode}
      />
      {mode === "signup" && <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" placeholder="Alice" />}
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        placeholder="you@example.com"
      />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" placeholder="At least 6 characters" />
      <ErrorText>{error}</ErrorText>
      {info && <Text style={{ color: colors.success }}>{info}</Text>}
      <Button title={mode === "signin" ? "Sign in" : "Create account"} onPress={submit} busy={busy} disabled={!email || password.length < 6} />
      {__DEV__ && <Muted>Local demo: alice@example.com / password123</Muted>}
    </Screen>
  );
}
