import { useState } from "react";
import { Text, View } from "react-native";
import { errorMessage, supabase } from "@/lib/supabase";
import { Big, Button, ErrorText, Field, LinkText, Muted, Screen, Segmented } from "@/ui/components";
import { colors } from "@/ui/theme";

const CODE_LENGTH = 6; // auth.email.otp_length in backend/supabase/config.jsonc

export default function SignInScreen() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [verifying, setVerifying] = useState<string | null>(null); // the email waiting for its code
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  function askForCode(address: string, message: string) {
    setVerifying(address);
    setCode("");
    setInfo(message);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setInfo(null);
    const address = email.trim();
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email: address, password });
        if (error) {
          // Signed up but never entered the code: send a fresh one.
          if (/not confirmed/i.test(error.message)) {
            const { error: resendError } = await supabase.auth.resend({ type: "signup", email: address });
            if (resendError) throw resendError;
            askForCode(address, `Your email is not verified yet. We sent a new code to ${address}.`);
            return;
          }
          throw error;
        }
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: address,
          password,
          options: { data: { display_name: name.trim() || undefined } },
        });
        if (error) throw error;
        if (!data.session) askForCode(address, `We sent a ${CODE_LENGTH}-digit code to ${address}.`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!verifying) return;
    setBusy(true);
    setError(null);
    // On success the auth listener receives the session and the app moves on.
    const { error } = await supabase.auth.verifyOtp({ email: verifying, token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setError(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Check it, or send a new one." : errorMessage(error));
  }

  async function resend() {
    if (!verifying) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.resend({ type: "signup", email: verifying });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else askForCode(verifying, `We sent a new code to ${verifying}.`);
  }

  if (verifying) {
    return (
      <Screen>
        <View style={{ gap: 6, marginTop: 40 }}>
          <Big>Verify your email</Big>
          <Muted>Enter the code from the email we sent to {verifying}.</Muted>
        </View>
        {info && <Text style={{ color: colors.success }}>{info}</Text>}
        <Field
          label="Verification code"
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, CODE_LENGTH))}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={CODE_LENGTH}
          placeholder="123456"
          autoFocus
          style={{ fontSize: 24, letterSpacing: 6, fontWeight: "700" }}
          onSubmitEditing={verify}
        />
        <ErrorText>{error}</ErrorText>
        <Button title="Verify" onPress={verify} busy={busy} disabled={code.length !== CODE_LENGTH} />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <LinkText onPress={resend}>Send a new code</LinkText>
          <LinkText
            onPress={() => {
              setVerifying(null);
              setInfo(null);
              setError(null);
            }}
          >
            Use a different email
          </LinkText>
        </View>
        {__DEV__ && <Muted>Local stack: read the code in Mailpit at http://127.0.0.1:54324</Muted>}
      </Screen>
    );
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
