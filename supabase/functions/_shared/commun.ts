// Mon parcours : fonctions partagées (conception : Kev Perfect)
// Accès d'un an (19,99 € par an, sans renouvellement automatique) : PayPal (API Orders v2 : compte PayPal, carte bancaire) et Stripe Checkout
// (Wero, Bancontact, virement instantané depuis sa banque, selon les moyens activés dans le tableau de bord Stripe).
import { createClient } from "npm:@supabase/supabase-js@2.120.1";

// Client avec la clé de service : contourne la sécurité des lignes, à n'utiliser que côté serveur
export const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region, x-supabase-api-version, accept, prefer",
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

// Ajoute un an d'accès (à partir de la fin de l'accès en cours s'il est encore actif). La condition sur la commande
// garantit qu'une même commande n'est comptée qu'une fois : elle est effacée dans la même mise à jour.
export async function grantYear(userId: string, column: "paypal_order_id" | "order_id", orderId: string) {
  const { data: p } = await admin.from("profiles").select("paid_until, trial_until, pay_provider").eq("id", userId).single();
  // payer pendant l'essai ne fait pas perdre les jours d'essai restants
  const until = new Date(Math.max(Date.now(), p?.paid_until ? Date.parse(p.paid_until) : 0, !p?.paid_until && p?.trial_until ? Date.parse(p.trial_until) : 0));
  until.setFullYear(until.getFullYear() + 1);
  const { data, error } = await admin.from("profiles")
    .update({ paid_at: new Date().toISOString(), paid_until: until.toISOString(), [column]: null })
    .eq("id", userId).eq(column, orderId).select("id");
  if (error) throw error;
  const ok = (data?.length ?? 0) > 0;
  // journal des paiements (tableau de bord de l'administrateur) ; une commande n'y entre qu'une fois
  if (ok) await admin.from("payments").upsert({ user_id: userId, provider: p?.pay_provider ?? (column === "order_id" ? "stripe" : "paypal"), amount_cents: Number(Deno.env.get("PRIX_CENTIMES") ?? "1999"), currency: "eur", ref: orderId }, { onConflict: "ref", ignoreDuplicates: true }).then(({ error }) => { if (error) console.error(error); });
  return ok;
}

// ---- PayPal (API Orders v2) ----
export const PP_LIVE = (Deno.env.get("PAYPAL_ENV") ?? "sandbox") === "production";
export const PP_CLIENT_ID = Deno.env.get("PAYPAL_CLIENT_ID") ?? "";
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

// Relit une commande PayPal : l'encaisse si l'acheteur l'a approuvée, puis ajoute un an d'accès si le montant est le bon
export async function syncPayPal(orderId: string, userId: string, priceCents: number) {
  let order = await paypal(`/v2/checkout/orders/${encodeURIComponent(orderId)}`);
  if (order.status === "APPROVED") {
    order = await paypal(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { method: "POST", body: {}, requestId: `capture-${orderId}` });
  }
  const unit = order.purchase_units?.[0];
  const cap = unit?.payments?.captures?.[0];
  const declined = cap?.status === "DECLINED" || cap?.status === "FAILED";
  const paid = order.status === "COMPLETED" && cap?.status === "COMPLETED" && cap?.amount?.currency_code === "EUR"
    && Math.round(Number(cap?.amount?.value) * 100) === priceCents && (unit?.custom_id ?? cap?.custom_id) === userId;
  if (paid) await grantYear(userId, "paypal_order_id", orderId);
  return { status: order.status as string, paid, declined, capture: (cap?.status ?? null) as string | null, reason: (cap?.status_details?.reason ?? null) as string | null };
}

// ---- Stripe (Checkout Sessions) ----
export const STRIPE_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";

export class StripeError extends Error {
  constructor(public status: number, public body: string) { super(`Stripe ${status}: ${body.slice(0, 300)}`); }
}

// Encode un objet imbriqué au format attendu par l'API Stripe (a[b][0][c]=...)
function form(obj: Record<string, unknown>, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v as Record<string, unknown>, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export async function stripe(path: string, init: { method?: string; body?: Record<string, unknown>; idempotency?: string } = {}) {
  if (!STRIPE_KEY) throw new StripeError(503, "STRIPE_SECRET_KEY manquant");
  const headers: Record<string, string> = { "Authorization": `Bearer ${STRIPE_KEY}` };
  if (init.body) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (init.idempotency) headers["Idempotency-Key"] = init.idempotency;
  const r = await fetch("https://api.stripe.com/v1" + path, { method: init.method ?? "GET", headers, body: init.body ? form(init.body).toString() : undefined });
  const text = await r.text();
  if (!r.ok) throw new StripeError(r.status, text);
  return text ? JSON.parse(text) : {};
}

// Relit une session Stripe Checkout et ajoute un an d'accès si elle est payée, au bon montant, pour ce compte
export async function syncStripe(sessionId: string, userId: string, priceCents: number) {
  const s = await stripe(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
  const paid = s.status === "complete" && s.payment_status === "paid" && s.currency === "eur"
    && s.amount_total === priceCents && s.client_reference_id === userId;
  if (paid) await grantYear(userId, "order_id", sessionId);
  return { status: s.status as string, paid, payment: (s.payment_status ?? null) as string | null };
}
