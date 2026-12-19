// Accès à vie à Mon parcours : paiement unique (19,99 € par défaut) avec Revolut. Actions :
//  payer      : crée la commande Revolut et renvoie l'adresse de la page de paiement
//  statut     : relit la commande chez Revolut et ouvre l'accès si elle est payée
//  installer  : (administrateur) crée chez Revolut le webhook qui signale les paiements
import { admin, cors, currentUser, getConfig, json, revolut, RevolutError, setConfig, SITE_URL, syncOrder } from "../_shared/commun.ts";

const PRICE_CENTS = Number(Deno.env.get("PRIX_CENTIMES") ?? "1999");
const WEBHOOK_EVENTS = ["ORDER_COMPLETED", "ORDER_AUTHORISED", "ORDER_PAYMENT_FAILED"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const user = await currentUser(req);
    if (!user) return json({ error: "Connecte-toi d'abord." }, 401);
    const { action } = await req.json().catch(() => ({}));
    const { data: p } = await admin.from("profiles").select("*").eq("id", user.id).single();
    if (!p) return json({ error: "Profil introuvable." }, 404);

    if (action === "statut") {
      if (p.order_id && !p.lifetime) await syncOrder(p.order_id).catch((e) => console.error(e));
      const { data } = await admin.from("profiles").select("lifetime, paid_at, free_access, role").eq("id", user.id).single();
      return json(data);
    }

    if (action === "payer") {
      if (p.lifetime) return json({ error: "Tu as déjà l'accès à vie." }, 409);
      if (p.order_id) {
        const s = await syncOrder(p.order_id).catch(() => null);
        if (s?.lifetime) return json({ error: "Tu as déjà l'accès à vie." }, 409);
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
    const detail = e instanceof RevolutError ? ` (Revolut ${e.status})` : "";
    return json({ error: "Le service de paiement ne répond pas comme prévu" + detail + ". Réessaie plus tard." }, 502);
  }
});
