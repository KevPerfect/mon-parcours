// Fichier complet à coller dans Supabase > Edge Functions > Deploy a new function > Via Editor
// Nom de la fonction : abonnement
// (généré à partir de supabase/functions/ : ne pas modifier ici)

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
// Mon parcours : fonctions partagées (conception : Kev Perfect)
// Paiement unique (accès à vie) : API Merchant de Revolut Business ou API Orders de PayPal.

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

// Accès à vie à Mon parcours : paiement unique (19,99 € par défaut) avec Revolut ou PayPal. Actions :
//  payer      : { fournisseur: 'revolut' | 'paypal' } crée la commande et renvoie l'adresse de la page de paiement
//  statut     : relit les commandes (et encaisse le paiement PayPal approuvé), puis ouvre l'accès si c'est payé
//  installer  : (administrateur) crée chez Revolut le webhook qui signale les paiements

const PRICE_CENTS = Number(Deno.env.get("PRIX_CENTIMES") ?? "1999");
const WEBHOOK_EVENTS = ["ORDER_COMPLETED", "ORDER_AUTHORISED", "ORDER_PAYMENT_FAILED"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const user = await currentUser(req);
    if (!user) return json({ error: "Connecte-toi d'abord." }, 401);
    const { action, fournisseur } = await req.json().catch(() => ({}));
    const { data: p } = await admin.from("profiles").select("*").eq("id", user.id).single();
    if (!p) return json({ error: "Profil introuvable." }, 404);

    if (action === "statut") {
      if (p.order_id && !p.lifetime) await syncOrder(p.order_id).catch((e) => console.error(e));
      if (p.paypal_order_id && !p.lifetime) await syncPayPal(p.paypal_order_id, user.id, PRICE_CENTS).catch((e) => console.error(e));
      const { data } = await admin.from("profiles").select("lifetime, paid_at, free_access, role").eq("id", user.id).single();
      return json(data);
    }

    if (action === "payer") {
      if (p.lifetime) return json({ error: "Tu as déjà l'accès à vie." }, 409);
      if (p.order_id) {
        const s = await syncOrder(p.order_id).catch(() => null);
        if (s?.lifetime) return json({ error: "Tu as déjà l'accès à vie." }, 409);
      }
      if (p.paypal_order_id) {
        const s = await syncPayPal(p.paypal_order_id, user.id, PRICE_CENTS).catch(() => null);
        if (s?.paid) return json({ error: "Tu as déjà l'accès à vie." }, 409);
      }
      if (fournisseur === "paypal") {
        const value = (PRICE_CENTS / 100).toFixed(2);
        const order = await paypal("/v2/checkout/orders", {
          method: "POST",
          requestId: `${user.id}-${new Date().toISOString().slice(0, 15)}`,
          body: {
            intent: "CAPTURE",
            purchase_units: [{ reference_id: "acces-a-vie", custom_id: user.id, description: "Mon parcours – accès à vie", amount: { currency_code: "EUR", value } }],
            payment_source: { paypal: { experience_context: {
              brand_name: "Mon parcours", locale: "fr-BE", user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING",
              return_url: `${SITE_URL}/merci.html?paiement=ok`, cancel_url: `${SITE_URL}/merci.html?paiement=annule`,
            } } },
          },
        });
        await admin.from("profiles").update({ paypal_order_id: order.id }).eq("id", user.id);
        const link = (order.links ?? []).find((l: { rel: string }) => l.rel === "payer-action" || l.rel === "approve");
        if (!link?.href) return json({ error: "La page de paiement PayPal n'a pas pu être créée." }, 502);
        return json({ url: link.href });
      }
      const order = await revolut("/api/orders", {
        method: "POST",
        idempotency: `${user.id}-${new Date().toISOString().slice(0, 15)}`,
        body: {
          amount: PRICE_CENTS,
          currency: "EUR",
          description: "Mon parcours – accès à vie",
          customer: { email: user.email },
          redirect_url: `${SITE_URL}/merci.html?paiement=ok`,
          merchant_order_data: { reference: user.id },
          metadata: { user_id: user.id },
        },
      });
      await admin.from("profiles").update({ order_id: order.id }).eq("id", user.id);
      if (!order.checkout_url) return json({ error: "La page de paiement n'a pas pu être créée." }, 502);
      return json({ url: order.checkout_url });
    }

    if (action === "installer") {
      if (p.role !== "admin") return json({ error: "Réservé à l'administrateur." }, 403);
      if (!(await getConfig("webhook_secret"))) {
        const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/revolut-webhook`;
        const wh = await revolut("/api/webhooks", { method: "POST", body: { url, events: WEBHOOK_EVENTS } });
        if (wh.signing_secret) await setConfig("webhook_secret", wh.signing_secret);
        await setConfig("webhook_id", wh.id ?? "");
      }
      return json({ webhook: "ok" });
    }

    return json({ error: "Action inconnue." }, 400);
  } catch (e) {
    console.error(e);
    const detail = e instanceof RevolutError ? ` (Revolut ${e.status})` : e instanceof PayPalError ? ` (PayPal ${e.status})` : "";
    return json({ error: "Le service de paiement ne répond pas comme prévu" + detail + ". Réessaie plus tard." }, 502);
  }
});
