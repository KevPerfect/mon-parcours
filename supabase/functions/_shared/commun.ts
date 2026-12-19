// Mon parcours : fonctions partagées (conception : Kev Perfect)
// Paiement : API Merchant de Revolut Business (abonnements).
import { createClient } from "npm:@supabase/supabase-js@2.120.1";

// Client avec la clé de service : contourne la sécurité des lignes, à n'utiliser que côté serveur
export const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

// Utilisateur connecté qui appelle la fonction (jeton Supabase)
export async function currentUser(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  return error ? null : data.user;
}

// Adresse du site : retour après le paiement (jamais une adresse fournie par l'appelant)
export const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://kevperfect.github.io/mon-parcours").replace(/\/$/, "");

// ---- Revolut ----
const SANDBOX = (Deno.env.get("REVOLUT_ENV") ?? "sandbox") !== "production";
const BASE = SANDBOX ? "https://sandbox-merchant.revolut.com" : "https://merchant.revolut.com";
const API_VERSION = Deno.env.get("REVOLUT_API_VERSION") ?? "2026-10-06";

export class RevolutError extends Error {
  constructor(public status: number, public body: string) { super(`Revolut ${status}: ${body.slice(0, 300)}`); }
}

export async function revolut(path: string, init: { method?: string; body?: unknown; idempotency?: string } = {}) {
  const headers: Record<string, string> = {
    "Authorization": `Bearer ${Deno.env.get("REVOLUT_SECRET_KEY") ?? ""}`,
    "Revolut-Api-Version": API_VERSION,
    "Accept": "application/json",
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.idempotency) headers["Idempotency-Key"] = init.idempotency;
  const r = await fetch(BASE + path, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  const text = await r.text();
  if (!r.ok) throw new RevolutError(r.status, text);
  return text ? JSON.parse(text) : {};
}

// Les réglages sont séparés entre le mode test (sandbox) et le mode réel (production)
export const MODE = SANDBOX ? "sandbox" : "production";
export async function getConfig(key: string) {
  const { data } = await admin.from("app_config").select("value").eq("key", `${key}:${MODE}`).maybeSingle();
  return data?.value as string | undefined;
}
export async function setConfig(key: string, value: string) {
  const { error } = await admin.from("app_config").upsert({ key: `${key}:${MODE}`, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}

// Fin de période : on prend la date que Revolut donne si elle existe, sinon un mois après le dernier paiement (+ 3 jours de marge)
function periodEnd(sub: Record<string, any>): string | null {
  const cands = [sub?.current_cycle?.end_date, sub?.current_cycle?.ends_at, sub?.active_cycle?.end_date, sub?.current_period_end, sub?.next_billing_date, sub?.next_cycle_start_date, sub?.billing_cycle?.end_date];
  for (const c of cands) { const d = c ? new Date(c) : null; if (d && !isNaN(+d)) return new Date(+d + 3 * 864e5).toISOString(); }
  return null;
}

// Recopie l'état d'un abonnement Revolut dans le profil
export async function syncSubscription(subId: string) {
  const sub = await revolut(`/api/subscriptions/${encodeURIComponent(subId)}`);
  const state = String(sub.state ?? "pending").toLowerCase();
  const { data: p } = await admin.from("profiles").select("id, sub_end").eq("sub_id", subId).maybeSingle();
  if (!p) return null;
  let end = periodEnd(sub);
  if (!end && state === "active") {
    // pas de date fournie : un mois à partir d'aujourd'hui, sans jamais raccourcir une période déjà payée
    const month = new Date(); month.setMonth(month.getMonth() + 1); month.setDate(month.getDate() + 3);
    end = p.sub_end && new Date(p.sub_end) > month ? p.sub_end : month.toISOString();
  }
  const update: Record<string, unknown> = { sub_status: state };
  if (end) update.sub_end = end;
  const { error } = await admin.from("profiles").update(update).eq("id", p.id);
  if (error) throw error;
  return { state, end: end ?? p.sub_end };
}
