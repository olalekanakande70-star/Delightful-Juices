-- Support Check Payment ('check_payment') on wholesale orders placed with a supermarket check coupon
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method IN ('zelle', 'cash_on_delivery', 'card_at_pickup', 'whatsapp_order', 'stripe_card', 'check_payment'));
