-- Mon parcours : paiement PayPal (en plus de Revolut)
alter table public.profiles add column if not exists paypal_order_id text;
alter table public.profiles add column if not exists pay_provider text;  -- revolut ou paypal (celui qui a servi au paiement)
