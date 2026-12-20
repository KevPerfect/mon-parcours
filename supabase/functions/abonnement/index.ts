// Accès à vie à Mon parcours : paiement unique (19,99 € par défaut), encaissé par PayPal. Actions :
//  config  : identifiant client PayPal (public) et environnement, pour afficher les champs de carte
//  payer   : { moyen: 'bancontact' | 'carte' | 'champs' | 'paypal', nom?, langue? } crée la commande ;
//            renvoie l'adresse de la page de paiement, ou { id } pour les champs de carte intégrés
//  statut  : relit la commande chez PayPal (et encaisse un paiement approuvé), puis ouvre l'accès si c'est payé
// Les numéros de carte sont saisis dans les champs sécurisés de PayPal (iframes) ou sur les pages de PayPal / de la banque :
// ils ne passent jamais par l'appli ni par ce serveur.
import { admin, cors, currentUser, json, paypal, PayPalError, PP_CLIENT_ID, PP_LIVE, SITE_URL, syncPayPal } from "../_shared/commun.ts";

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
