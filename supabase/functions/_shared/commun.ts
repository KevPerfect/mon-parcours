// Mon parcours : fonctions partagées (conception : Kev Perfect)
// Paiement : API Merchant de Revolut Business (paiement unique, accès à vie).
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

// Relit une commande Revolut et, si elle est payée, ouvre l'accès à vie du compte concerné
export async function syncOrder(orderId: string) {
  const order = await revolut(`/api/orders/${encodeURIComponent(orderId)}`);
  const state = String(order.state ?? "").toLowerCase();
  const { data: p } = await admin.from("profiles").select("id, lifetime").eq("order_id", orderId).maybeSingle();
  if (!p) return { state, lifetime: false };
  if (state === "completed" && !p.lifetime) {
    const { error } = await admin.from("profiles").update({ lifetime: true, paid_at: new Date().toISOString() }).eq("id", p.id);
    if (error) throw error;
  }
  return { state, lifetime: p.lifetime || state === "completed" };
}
