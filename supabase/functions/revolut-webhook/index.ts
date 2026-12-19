// Reçoit les événements de Revolut et met à jour l'abonnement dans la base.
// La signature (HMAC-SHA256 de "v1.{horodatage}.{corps}") est vérifiée avant tout traitement.
import { getConfig, revolut, syncSubscription } from "../_shared/commun.ts";

const enc = new TextEncoder();
async function hmacHex(secret: string, msg: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Méthode non permise", { status: 405 });
  const body = await req.text();
  const secret = await getConfig("webhook_secret");
  const ts = req.headers.get("Revolut-Request-Timestamp") ?? "";
  const sigs = (req.headers.get("Revolut-Signature") ?? "").split(",").map((s) => s.trim());
  if (!secret || !ts || Math.abs(Date.now() - Number(ts)) > 5 * 60 * 1000) return new Response("Requête refusée", { status: 401 });
  const expected = "v1=" + await hmacHex(secret, `v1.${ts}.${body}`);
  if (!sigs.some((s) => sameText(s, expected))) return new Response("Signature invalide", { status: 401 });

  try {
    const ev = JSON.parse(body);
    // On ne se fie pas au contenu de l'événement : on relit l'abonnement chez Revolut
    let subId = ev.subscription_id ?? ev.subscription?.id ?? ev.order?.subscription_data?.subscription_id ?? ev.subscription_data?.subscription_id;
    if (!subId && ev.order_id) {
      const order = await revolut(`/api/orders/${encodeURIComponent(ev.order_id)}`).catch(() => null);
      subId = order?.subscription_data?.subscription_id;
    }
    if (subId) await syncSubscription(String(subId));
    return new Response(JSON.stringify({ recu: true }), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    console.error(e);
    return new Response("Erreur de traitement", { status: 500 });
  }
});
