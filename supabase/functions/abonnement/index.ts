// Abonnement mensuel (2 €) avec Revolut. Actions :
//  payer      : crée le client et l'abonnement Revolut, renvoie l'adresse de la page de paiement
//  statut     : relit l'abonnement chez Revolut et met le profil à jour
//  resilier   : résilie l'abonnement (accès gardé jusqu'à la fin de la période payée)
//  installer  : (administrateur) crée le plan à 2 €/mois et le webhook chez Revolut
import { admin, cors, currentUser, getConfig, json, revolut, RevolutError, setConfig, SITE_URL, syncSubscription } from "../_shared/commun.ts";

const PRICE_CENTS = Number(Deno.env.get("PRIX_CENTIMES") ?? "200");
const WEBHOOK_EVENTS = ["ORDER_COMPLETED", "ORDER_PAYMENT_FAILED", "SUBSCRIPTION_INITIATED", "SUBSCRIPTION_OVERDUE", "SUBSCRIPTION_CANCELLED", "SUBSCRIPTION_FINISHED"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const user = await currentUser(req);
    if (!user) return json({ error: "Connecte-toi d'abord." }, 401);
    const { action } = await req.json().catch(() => ({}));
    const { data: p } = await admin.from("profiles").select("*").eq("id", user.id).single();
    if (!p) return json({ error: "Profil introuvable." }, 404);

    if (action === "statut") {
      if (p.sub_id) await syncSubscription(p.sub_id);
      const { data } = await admin.from("profiles").select("sub_status, sub_end, free_access, role").eq("id", user.id).single();
      return json(data);
    }

    if (action === "payer") {
      const variation = await getConfig("plan_variation_id");
      if (!variation) return json({ error: "L'abonnement n'est pas encore ouvert. Réessaie bientôt." }, 503);
      if (p.sub_id) {
        const s = await syncSubscription(p.sub_id).catch(() => null);
        if (s && ["active", "overdue"].includes(s.state)) return json({ error: "Ton abonnement est déjà actif." }, 409);
      }
      const newCustomer = async () => {
        const c = await revolut("/api/customers", { method: "POST", body: { email: user.email } });
        await admin.from("profiles").update({ pay_customer_id: c.id }).eq("id", user.id);
        return c.id as string;
      };
      let customer = (p.pay_customer_id as string | null) ?? await newCustomer();
      const subscribe = (cust: string) => revolut("/api/subscriptions", {
        method: "POST",
        idempotency: `${user.id}-${cust}-${new Date().toISOString().slice(0, 13)}`,
        body: { plan_variation_id: variation, customer_id: cust, external_reference: user.id, setup_order_redirect_url: `${SITE_URL}/merci.html?paiement=ok` },
      });
      let sub;
      try { sub = await subscribe(customer); }
      catch (e) {
        // client créé dans l'autre mode (test / réel) ou supprimé chez Revolut : on en crée un nouveau
        if (!(e instanceof RevolutError) || e.status >= 500 || !p.pay_customer_id) throw e;
        customer = await newCustomer();
        sub = await subscribe(customer);
      }
      await admin.from("profiles").update({ sub_id: sub.id, sub_status: String(sub.state ?? "pending").toLowerCase() }).eq("id", user.id);
      const orderId = sub.setup_order_id ?? sub.setup_order?.id;
      const order = orderId ? await revolut(`/api/orders/${encodeURIComponent(orderId)}`) : null;
      if (!order?.checkout_url) return json({ error: "La page de paiement n'a pas pu être créée." }, 502);
      return json({ url: order.checkout_url });
    }

    if (action === "resilier") {
      if (!p.sub_id) return json({ error: "Aucun abonnement à résilier." }, 404);
      await revolut(`/api/subscriptions/${encodeURIComponent(p.sub_id)}/cancel`, { method: "POST", body: {} });
      const s = await syncSubscription(p.sub_id).catch(() => null);
      return json({ ok: true, state: s?.state ?? "cancelled", end: s?.end ?? p.sub_end });
    }

    if (action === "installer") {
      if (p.role !== "admin") return json({ error: "Réservé à l'administrateur." }, 403);
      const out: Record<string, string> = {};
      let variation = await getConfig("plan_variation_id");
      if (!variation) {
        const plan = await revolut("/api/subscription-plans", {
          method: "POST",
          body: { name: "Mon parcours – abonnement mensuel", variations: [{ phases: [{ ordinal: 1, cycle_duration: "P1M", amount: PRICE_CENTS, currency: "EUR" }] }] },
        });
        variation = plan.variations?.[0]?.id;
        if (!variation) return json({ error: "Plan créé mais sans variation." }, 502);
        await setConfig("plan_id", plan.id);
        await setConfig("plan_variation_id", variation);
      }
      out.plan = variation!;
      if (!(await getConfig("webhook_secret"))) {
        const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/revolut-webhook`;
        const wh = await revolut("/api/webhooks", { method: "POST", body: { url, events: WEBHOOK_EVENTS } });
        if (wh.signing_secret) await setConfig("webhook_secret", wh.signing_secret);
        await setConfig("webhook_id", wh.id ?? "");
      }
      out.webhook = "ok";
      return json(out);
    }

    return json({ error: "Action inconnue." }, 400);
  } catch (e) {
    console.error(e);
    const detail = e instanceof RevolutError ? ` (Revolut ${e.status})` : "";
    return json({ error: "Le service de paiement ne répond pas comme prévu" + detail + ". Réessaie plus tard." }, 502);
  }
});
