// Accès à vie à Mon parcours : paiement unique (19,99 € par défaut), encaissé par PayPal. Actions :
//  payer   : { moyen: 'bancontact' | 'carte' | 'paypal', nom? } crée la commande et renvoie l'adresse de la page de paiement
//  statut  : relit la commande chez PayPal (et encaisse un paiement approuvé), puis ouvre l'accès si c'est payé
// Les données de carte ou de banque sont saisies sur les pages de PayPal ou de la banque, jamais dans l'appli.
import { admin, cors, currentUser, json, paypal, PayPalError, SITE_URL, syncPayPal } from "../_shared/commun.ts";

const PRICE_CENTS = Number(Deno.env.get("PRIX_CENTIMES") ?? "1999");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...cors, "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ?? cors["Access-Control-Allow-Headers"], "Access-Control-Max-Age": "86400" } });
  try {
    const user = await currentUser(req);
    if (!user) return json({ error: "Connecte-toi d'abord." }, 401);
    const { action, moyen, nom } = await req.json().catch(() => ({}));
    const { data: p } = await admin.from("profiles").select("*").eq("id", user.id).single();
    if (!p) return json({ error: "Profil introuvable." }, 404);

    if (action === "statut") {
      if (p.paypal_order_id && !p.lifetime) await syncPayPal(p.paypal_order_id, user.id, PRICE_CENTS).catch((e) => console.error(e));
      const { data } = await admin.from("profiles").select("lifetime, paid_at, pay_provider, free_access, role").eq("id", user.id).single();
      return json(data);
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
        body.application_context = { locale: "fr-BE", ...back };
      } else {
        // carte : page PayPal ouverte directement sur « Payer par carte », sans compte PayPal
        body.payment_source = { paypal: { experience_context: {
          brand_name: "Mon parcours", locale: "fr-BE", user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING",
          landing_page: moyen === "carte" ? "GUEST_CHECKOUT" : "LOGIN", ...back,
        } } };
      }
      const order = await paypal("/v2/checkout/orders", { method: "POST", requestId: `${user.id}-${moyen}-${Date.now()}`, body });
      await admin.from("profiles").update({ paypal_order_id: order.id, pay_provider: ["bancontact", "carte"].includes(moyen) ? moyen : "paypal" }).eq("id", user.id);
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
