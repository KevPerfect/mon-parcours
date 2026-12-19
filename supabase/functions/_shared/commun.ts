// Mon parcours : fonctions partagées (conception : Kev Perfect)
// Paiement unique (accès à vie) : API Merchant de Revolut Business ou API Orders de PayPal.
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
    const { error } = await admin.from("profiles").update({ lifetime: true, paid_at: new Date().toISOString(), pay_provider: "revolut" }).eq("id", p.id);
    if (error) throw error;
  }
  return { state, lifetime: p.lifetime || state === "completed" };
}

// ---- PayPal (API Orders v2) ----
const PP_LIVE = (Deno.env.get("PAYPAL_ENV") ?? "sandbox") === "production";
const PP_BASE = PP_LIVE ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
let ppToken: { value: string; until: number } | null = null;

export class PayPalError extends Error {
  constructor(public status: number, public body: string) { super(`PayPal ${status}: ${body.slice(0, 300)}`); }
}

async function paypalToken() {
  if (ppToken && ppToken.until > Date.now() + 60_000) return ppToken.value;
  const id = Deno.env.get("PAYPAL_CLIENT_ID") ?? "", secret = Deno.env.get("PAYPAL_SECRET") ?? "";
  const r = await fetch(PP_BASE + "/v1/oauth2/token", {
    method: "POST",
    headers: { "Authorization": "Basic " + btoa(`${id}:${secret}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  const t = await r.text();
  if (!r.ok) throw new PayPalError(r.status, t);
  const j = JSON.parse(t);
  ppToken = { value: j.access_token, until: Date.now() + (j.expires_in ?? 300) * 1000 };
  return ppToken.value;
}

export async function paypal(path: string, init: { method?: string; body?: unknown; requestId?: string } = {}) {
  const headers: Record<string, string> = { "Authorization": `Bearer ${await paypalToken()}`, "Content-Type": "application/json", "Prefer": "return=representation" };
  if (init.requestId) headers["PayPal-Request-Id"] = init.requestId;
  const r = await fetch(PP_BASE + path, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  const text = await r.text();
  if (!r.ok) throw new PayPalError(r.status, text);
  return text ? JSON.parse(text) : {};
}

// Relit une commande PayPal : l'encaisse si l'acheteur l'a approuvée, puis ouvre l'accès à vie si le montant est le bon
export async function syncPayPal(orderId: string, userId: string, priceCents: number) {
  let order = await paypal(`/v2/checkout/orders/${encodeURIComponent(orderId)}`);
  if (order.status === "APPROVED") {
    order = await paypal(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { method: "POST", body: {}, requestId: `capture-${orderId}` });
  }
  const unit = order.purchase_units?.[0];
  const cap = unit?.payments?.captures?.[0];
  const paid = order.status === "COMPLETED" && cap?.status === "COMPLETED" && cap?.amount?.currency_code === "EUR"
    && Math.round(Number(cap?.amount?.value) * 100) === priceCents && (unit?.custom_id ?? cap?.custom_id) === userId;
  if (paid) {
    const { error } = await admin.from("profiles").update({ lifetime: true, paid_at: new Date().toISOString(), pay_provider: "paypal" }).eq("id", userId).eq("lifetime", false);
    if (error) throw error;
  }
  return { status: order.status as string, paid };
}
