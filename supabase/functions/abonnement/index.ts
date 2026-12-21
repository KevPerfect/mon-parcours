// Accès à Mon parcours : 19,99 € (par défaut) pour un an, sans renouvellement automatique, encaissé par PayPal ou par Stripe.
// Chaque paiement ajoute un an (à partir de la fin de l'accès en cours). Actions :
//  config  : identifiant client PayPal (public) et environnement, pour afficher les champs de carte
//  payer   : { moyen: 'banque' | 'carte' | 'champs' | 'paypal' | 'bancontact', nom?, langue? } crée la commande ;
//            'banque' = page Stripe Checkout (Wero, Bancontact, banques…) ; renvoie l'adresse de la page de paiement,
//            ou { id } pour les champs de carte intégrés
//  statut  : relit la commande chez PayPal / la session chez Stripe, puis ajoute un an d'accès si c'est payé
//  admin   : { op: 'verifier' | 'supprimer', cible } (administrateur seulement) : aide sur le compte d'un client
// Les numéros de carte sont saisis dans les champs sécurisés de PayPal (iframes) ou sur les pages de PayPal / de la banque :
// ils ne passent jamais par l'appli ni par ce serveur.
import { admin, cors, currentUser, json, paypal, PayPalError, PP_CLIENT_ID, PP_LIVE, SITE_URL, stripe, StripeError, syncPayPal, syncStripe } from "../_shared/commun.ts";

const LOCALES: Record<string, string> = { fr: "fr-BE", en: "en-GB", nl: "nl-BE", de: "de-DE" };
const STRIPE_LOCALES: Record<string, string> = { fr: "fr", en: "en-GB", nl: "nl", de: "de" };

const PRICE_CENTS = Number(Deno.env.get("PRIX_CENTIMES") ?? "1999");
const DAY = 86_400_000;
type Profil = { role?: string; free_access?: boolean; lifetime?: boolean; paid_until?: string | null; trial_until?: string | null };
// Mois d'essai gratuit en cours (jamais payé)
const essai = (p: Profil | null) => !!p && !p.paid_until && !p.lifetime && !!p.trial_until && Date.parse(p.trial_until) > Date.now();
// Accès actif : administrateur, accès offert, ancien accès à vie, ou année payée pas encore terminée
const actif = (p: Profil | null) => !!p && (p.role === "admin" || !!p.free_access || (!!p.lifetime && !p.paid_until) || (!!p.paid_until && Date.parse(p.paid_until) > Date.now()) || essai(p));
// Renouvellement possible pendant les 30 derniers jours de l'année payée
const renouvelable = (p: Profil) => !actif(p) || essai(p) || (!!p.paid_until && Date.parse(p.paid_until) - Date.now() < 30 * DAY && p.role !== "admin" && !p.free_access);

// Relit chez PayPal / Stripe la dernière commande d'un compte et ajoute l'année si elle est payée
async function verifier(p: Record<string, any>, uid: string) {
  let refus = false, pp: Record<string, unknown> | null = null;
  if (p.paypal_order_id) {
    const s = await syncPayPal(p.paypal_order_id, uid, PRICE_CENTS).catch((e) => {
      console.error(e);
      if (e instanceof PayPalError) {
        if (e.status === 422) refus = true;
        pp = { erreur: e.status, detail: String(e.message ?? "").match(/"issue"\s*:\s*"([^"]+)"/)?.[1] ?? null };
      }
      return null;
    });
    if (s) { pp = { status: s.status, capture: s.capture, reason: s.reason }; if (s.declined) refus = true; }
  }
  if (String(p.order_id ?? "").startsWith("cs_")) {
    const s = await syncStripe(p.order_id, uid, PRICE_CENTS).catch((e) => {
      console.error(e);
      if (e instanceof StripeError) pp = { erreur: e.status, detail: "Stripe" };
      return null;
    });
    if (s && !s.paid) pp = { status: "Stripe " + s.status, capture: s.payment, reason: null };
  }
  return { refus, pp };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...cors, "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ?? cors["Access-Control-Allow-Headers"], "Access-Control-Max-Age": "86400" } });
  try {
    const user = await currentUser(req);
    if (!user) return json({ error: "Connecte-toi d'abord." }, 401);
    const body = await req.json().catch(() => ({}));
    const { action, moyen, nom, langue } = body;
    const locale = LOCALES[String(langue)] ?? "fr-BE";
    if (action === "config") return json({ clientId: PP_CLIENT_ID, env: PP_LIVE ? "production" : "sandbox" });
    const { data: p } = await admin.from("profiles").select("*").eq("id", user.id).single();
    if (!p) return json({ error: "Profil introuvable." }, 404);

    if (action === "statut") {
      const { refus, pp } = await verifier(p, user.id);
      const { data } = await admin.from("profiles").select("lifetime, paid_at, paid_until, trial_until, pay_provider, free_access, role").eq("id", user.id).single();
      return json({ ...data, refus: refus && !actif(data), pp });
    }

    // Outils de l'administrateur : vérifier le paiement d'un client, supprimer un compte
    if (action === "admin") {
      if (p.role !== "admin") return json({ error: "Réservé à l'administrateur." }, 403);
      const cible = String(body.cible ?? "");
      const { data: c } = await admin.from("profiles").select("*").eq("id", cible).single();
      if (!c) return json({ error: "Compte introuvable." }, 404);
      if (body.op === "verifier") {
        const r = await verifier(c, cible);
        const { data } = await admin.from("profiles").select("*").eq("id", cible).single();
        return json({ profil: data, pp: r.pp, refus: r.refus });
      }
      if (body.op === "supprimer") {
        if (cible === user.id || c.role === "admin") return json({ error: "Un compte administrateur ne peut pas être supprimé ici." }, 400);
        const { error } = await admin.auth.admin.deleteUser(cible);
        if (error) return json({ error: "Suppression impossible : " + error.message }, 500);
        return json({ ok: true });
      }
      return json({ error: "Opération inconnue." }, 400);
    }

    if (action === "payer") {
      if (!renouvelable(p)) return json({ error: "Ton accès est déjà actif. Tu pourras le prolonger pendant le dernier mois." }, 409);
      if (p.paypal_order_id) {
        const s = await syncPayPal(p.paypal_order_id, user.id, PRICE_CENTS).catch(() => null);
        if (s?.paid) return json({ error: "Ton paiement précédent vient d'être confirmé : ton accès est prolongé d'un an." }, 409);
      }
      if (String(p.order_id ?? "").startsWith("cs_")) {
        const s = await syncStripe(p.order_id, user.id, PRICE_CENTS).catch(() => null);
        if (s?.paid) return json({ error: "Ton paiement précédent vient d'être confirmé : ton accès est prolongé d'un an." }, 409);
      }
      if (moyen === "banque") {
        // Stripe Checkout : la page propose les moyens activés dans le tableau de bord Stripe (Wero, Bancontact,
        // iDEAL, EPS…) selon le pays de l'acheteur ; QR code sur ordinateur, app bancaire sur téléphone
        const session = await stripe("/checkout/sessions", {
          method: "POST",
          idempotency: `${user.id}-banque-${Date.now()}`,
          body: {
            mode: "payment",
            client_reference_id: user.id,
            customer_email: user.email ?? undefined,
            locale: STRIPE_LOCALES[String(langue)] ?? "auto",
            line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: PRICE_CENTS, product_data: { name: "Mon parcours – accès 1 an" } } }],
            metadata: { user_id: user.id },
            payment_intent_data: { metadata: { user_id: user.id } },
            success_url: `${SITE_URL}/app/?paiement=ok`,
            cancel_url: `${SITE_URL}/app/?paiement=annule`,
          },
        });
        if (!session?.url) return json({ error: "La page de paiement n'a pas pu être créée." }, 502);
        await admin.from("profiles").update({ order_id: session.id, pay_provider: "stripe" }).eq("id", user.id);
        return json({ url: session.url });
      }
      const value = (PRICE_CENTS / 100).toFixed(2);
      const back = { return_url: `${SITE_URL}/app/?paiement=ok`, cancel_url: `${SITE_URL}/app/?paiement=annule` };
      const body: Record<string, unknown> = {
        intent: "CAPTURE",
        purchase_units: [{ reference_id: "acces-a-vie", custom_id: user.id, description: "Mon parcours – accès 1 an", amount: { currency_code: "EUR", value } }],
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
    const detail = e instanceof PayPalError ? ` (PayPal ${e.status})` : e instanceof StripeError ? (e.status === 503 ? " (Stripe n'est pas encore configuré : secret STRIPE_SECRET_KEY)" : ` (Stripe ${e.status})`) : "";
    return json({ error: "Le service de paiement ne répond pas comme prévu" + detail + ". Réessaie plus tard." }, 502);
  }
});
