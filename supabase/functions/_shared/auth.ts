// Shared caller identification for edge functions.
// Never trust wallet / user ids from the request body — derive them here.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

export type Caller =
  | { kind: "service" }
  | { kind: "user"; userId: string; isAdmin: boolean; wallet: string | null };

export function serviceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
}

/** Returns who is calling, or null when the request carries no valid credentials. */
export async function getCaller(req: Request): Promise<Caller | null> {
  const header = req.headers.get("Authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceKey && token === serviceKey) return { kind: "service" };

  const admin = serviceClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return null;
  const userId = data.user.id;

  const [{ data: roleRow }, { data: profile }] = await Promise.all([
    admin.from("user_roles").select("role").eq("user_id", userId).eq("role", "admin").maybeSingle(),
    admin.from("profiles").select("wallet_address").eq("id", userId).maybeSingle(),
  ]);
  return {
    kind: "user",
    userId,
    isAdmin: !!roleRow,
    wallet: profile?.wallet_address ? String(profile.wallet_address).toLowerCase() : null,
  };
}

export function isPrivileged(c: Caller | null): boolean {
  return !!c && (c.kind === "service" || c.isAdmin);
}
