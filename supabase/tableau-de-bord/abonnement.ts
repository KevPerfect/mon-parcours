// Fichier complet à coller dans Supabase > Edge Functions > Deploy a new function > Via Editor
// Nom de la fonction : abonnement
// (généré à partir de supabase/functions/ : ne pas modifier ici)

// Mon parcours : fonctions partagées (conception : Kev Perfect)
// Paiement unique (accès à vie) avec PayPal (API Orders v2) : compte PayPal, carte bancaire ou Bancontact.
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

// Relit une commande PayPal : l'encaisse si l'acheteur l'a approuvée, puis ouvre l'accès à vie si le montant est le bon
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
  if (paid) {
    const { error } = await admin.from("profiles").update({ lifetime: true, paid_at: new Date().toISOString() }).eq("id", userId).eq("lifetime", false);
    if (error) throw error;
  }
  return { status: order.status as string, paid, declined, capture: (cap?.status ?? null) as string | null, reason: (cap?.status_details?.reason ?? null) as string | null };
}

// Accès à vie à Mon parcours : paiement unique (19,99 € par défaut), encaissé par PayPal. Actions :
//  config  : identifiant client PayPal (public) et environnement, pour afficher les champs de carte
//  payer   : { moyen: 'bancontact' | 'carte' | 'champs' | 'paypal', nom?, langue? } crée la commande ;
//            renvoie l'adresse de la page de paiement, ou { id } pour les champs de carte intégrés
//  statut  : relit la commande chez PayPal (et encaisse un paiement approuvé), puis ouvre l'accès si c'est payé
// Les numéros de carte sont saisis dans les champs sécurisés de PayPal (iframes) ou sur les pages de PayPal / de la banque :
// ils ne passent jamais par l'appli ni par ce serveur.

const LOCALES: Record<string, string> = { fr: "fr-BE", en: "en-GB", nl: "nl-BE", de: "de-DE" };

const PRICE_CENTS = Number(Deno.env.get("PRIX_CENTIMES") ?? "1999");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...cors, "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ?? cors["Access-Control-Allow-Headers"], "Access-Control-Max-Age": "86400" } });
  try {
    const user = await currentUser(req);
    if (!user) return json({ error: "Connecte-toi d'abord." }, 401);
    const { action, moyen, nom, langue } = await req.json().catch(() => ({}));
    const locale = LOCALES[String(langue)] ?? "fr-BE";
    if (action === "config") return json({ clientId: PP_CLIENT_ID, env: PP_LIVE ? "production" : "sandbox" });
    const { data: p } = await admin.from("profiles").select("*").eq("id", user.id).single();
    if (!p) return json({ error: "Profil introuvable." }, 404);

    if (action === "statut") {
      let refus = false, pp: Record<string, unknown> | null = null;
      if (p.paypal_order_id && !p.lifetime) {
        const s = await syncPayPal(p.paypal_order_id, user.id, PRICE_CENTS).catch((e) => {
          console.error(e);
          if (e instanceof PayPalError) {
            if (e.status === 422) refus = true;
            pp = { erreur: e.status, detail: String(e.message ?? "").match(/"issue"\s*:\s*"([^"]+)"/)?.[1] ?? null };
          }
          return null;
        });
        if (s) { pp = { status: s.status, capture: s.capture, reason: s.reason }; if (s.declined) refus = true; }
      }
      const { data } = await admin.from("profiles").select("lifetime, paid_at, pay_provider, free_access, role").eq("id", user.id).single();
      return json({ ...data, refus: refus && !data?.lifetime, pp });
    }

    if (action === "payer") {
      if (p.lifetime) return json({ error: "Tu as déjà l'accès à vie." }, 409);
      if (p.paypal_order_id) {
        const s = await syncPayPal(p.paypal_order_id, user.id, PRICE_CENTS).catch(() => null);
        if (s?.paid) return json({ error: "Tu as déjà l'accès à vie." }, 409);
      }
      const value = (PRICE_CENTS / 100).toFixed(2);
      const back = { return_url: `${SITE_URL}/merci.html?paiement=ok`, cancel_url: `${SITE_URL}/merci.html?paiement=annule` };
      const body: Record<string, unknown> = {
        intent: "CAPTURE",
        purchase_units: [{ reference_id: "acces-a-vie", custom_id: user.id, description: "Mon parcours – accès à vie", amount: { currency_code: "EUR", value } }],
      };
      if (moyen === "bancontact") {
        const holder = String(nom ?? "").trim().slice(0, 100);
        if (holder.length < 3) return json({ error: "Indique le nom du titulaire du compte Bancontact." }, 400);
        body.payment_source = { bancontact: { name: holder, country_code: "BE" } };
        body.processing_instruction = "ORDER_COMPLETE_ON_PAYMENT_APPROVAL";
        body.application_context = { locale, ...back };
      } else if (moyen === "champs") {
        // champs de carte intégrés (PayPal Card Fields) : 3D Secure quand la banque l'exige (DSP2)
        body.payment_source = { card: {
          attributes: { verification: { method: "SCA_WHEN_REQUIRED" } },
          experience_context: { shipping_preference: "NO_SHIPPING", ...back },
        } };
      } else {
        // carte : page PayPal ouverte directement sur « Payer par carte », sans compte PayPal
        body.payment_source = { paypal: { experience_context: {
          brand_name: "Mon parcours", locale, user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING",
          landing_page: moyen === "carte" ? "GUEST_CHECKOUT" : "LOGIN", ...back,
        } } };
      }
      const order = await paypal("/v2/checkout/orders", { method: "POST", requestId: `${user.id}-${moyen}-${Date.now()}`, body });
      await admin.from("profiles").update({ paypal_order_id: order.id, pay_provider: ["bancontact", "carte", "champs"].includes(moyen) ? (moyen === "champs" ? "carte" : moyen) : "paypal" }).eq("id", user.id);
      if (moyen === "champs") return json({ id: order.id });
      const link = (order.links ?? []).find((l: { rel: string }) => l.rel === "payer-action" || l.rel === "approve");
      if (!link?.href) return json({ error: "La page de paiement n'a pas pu être créée." }, 502);
      return json({ url: link.href });
    }

    return json({ error: "Action inconnue." }, 400);
  } catch (e) {
    console.error(e);
    const detail = e instanceof PayPalError ? ` (PayPal ${e.status})` : "";
    return json({ error: "Le service de paiement ne répond pas comme prévu" + detail + ". Réessaie plus tard." }, 502);
  }
});
