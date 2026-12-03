import { unwrap, useAsync } from "@/lib/useAsync";
import { supabase, type Views } from "@/lib/supabase";

export type Friend = Views<"v_my_friends">;

/** Friends, guests and pending requests, each with their balance (positive: they owe me). */
export function useFriends() {
  return useAsync(async () => unwrap(await supabase.from("v_my_friends").select("*").order("display_name")), []);
}

/** People I can put on an expense: accepted friends and my guests. */
export function splittable(friends: Friend[] | null): { user_id: string; display_name: string; is_guest: boolean }[] {
  return (friends ?? [])
    .filter((f) => f.status === "accepted" && f.user_id && f.display_name)
    .map((f) => ({ user_id: f.user_id!, display_name: f.display_name!, is_guest: !!f.is_guest }));
}

export function balanceLine(name: string, amount: number, format: (n: number) => string): string {
  if (amount > 0) return `${name} owes you ${format(amount)}`;
  if (amount < 0) return `You owe ${name} ${format(-amount)}`;
  return "All settled up";
}
