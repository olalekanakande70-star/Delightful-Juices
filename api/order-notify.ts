import {
  getServiceSupabaseClient,
  requireAdminUser,
} from './_lib/stripeGateway.ts';
import {
  getEmailTransportStatus,
  sendOrderNotificationEmail,
  OrderRecordForEmail,
} from './_lib/orderEmail.ts';

function sanitizeId(raw: unknown, maxLen = 100): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

async function fetchOrderRecordWithRetry(
  orderId: string,
  orderNumber: string
): Promise<OrderRecordForEmail | null> {
  const supabase = getServiceSupabaseClient();
  if (!supabase) return null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await supabase
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .eq('order_number', orderNumber)
      .maybeSingle();

    if (!error && data) {
      return data as OrderRecordForEmail;
    }

    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }

  return null;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    const auth = await requireAdminUser(req);
    if (!auth.authorized) {
      return res.status(auth.statusCode).json({ error: 'UNAUTHORIZED', message: auth.error });
    }

    const status = getEmailTransportStatus();
    return res.status(200).json(status);
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const action = String(body.action || 'new_order').toLowerCase();

  // Admin-only actions: send test notification or resend existing order email
  if (action === 'test' || action === 'resend') {
    const auth = await requireAdminUser(req);
    if (!auth.authorized) {
      return res.status(auth.statusCode).json({ error: 'UNAUTHORIZED', message: auth.error });
    }

    if (action === 'test') {
      const sampleOrder: OrderRecordForEmail = {
        id: `test-${Date.now()}`,
        order_number: `DJ-TEST-${Math.floor(1000 + Math.random() * 9000)}`,
        customer_name: 'Test Customer (Admin Verification)',
        customer_email: auth.email || 'admin@delightfuljuices.com',
        customer_phone: '(484) 792-8023',
        delivery_method: 'local_delivery',
        delivery_address: '500 W Broad St, Quakertown, PA 18951',
        delivery_time_slot: 'Afternoon (1:00 PM - 5:00 PM)',
        notes: 'Verification email sent from Admin CMS Orders dashboard.',
        items: [
          {
            productId: 'prod-zobo',
            productName: 'Zobo (Hibiscus / Sorrel)',
            size: '16oz',
            sizeLabel: '16oz Daily Refresh',
            unitPrice: 7,
            quantity: 2,
            totalPrice: 14,
          },
          {
            productId: 'prod-tigernut',
            productName: 'Tigernut Milk (Kunu Aya)',
            size: '16oz',
            sizeLabel: '16oz Daily Refresh',
            unitPrice: 7,
            quantity: 1,
            totalPrice: 7,
          },
        ],
        subtotal: 21,
        delivery_fee: 0,
        total: 21,
        payment_method: 'stripe_card',
        payment_status: 'paid',
        status: 'pending',
        created_at: new Date().toISOString(),
      };

      const result = await sendOrderNotificationEmail(sampleOrder, 'test_notification', {
        force: true,
      });

      if (!result.sent) {
        return res.status(result.reason === 'EMAIL_NOT_CONFIGURED' ? 400 : 500).json({
          sent: false,
          recipient: result.recipient,
          provider: result.provider,
          message:
            result.error ||
            'Email delivery credentials are not configured on the server yet. Set SMTP_USER and SMTP_PASS (Gmail App Password) or RESEND_API_KEY in server environment variables.',
        });
      }

      return res.status(200).json({
        sent: true,
        recipient: result.recipient,
        provider: result.provider,
        message: `Test order email sent to ${result.recipient}!`,
      });
    }

    const orderId = sanitizeId(body.orderId);
    const orderNumber = sanitizeId(body.orderNumber);
    if (!orderId || !orderNumber) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Order ID and number are required.' });
    }

    const existingOrder = await fetchOrderRecordWithRetry(orderId, orderNumber);
    if (!existingOrder) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Order record not found.' });
    }

    const result = await sendOrderNotificationEmail(existingOrder, 'new_order', { force: true });
    if (!result.sent) {
      return res.status(result.reason === 'EMAIL_NOT_CONFIGURED' ? 400 : 500).json({
        sent: false,
        recipient: result.recipient,
        message:
          result.error ||
          'Server email credentials (SMTP_USER / SMTP_PASS or RESEND_API_KEY) are not configured yet.',
      });
    }

    return res.status(200).json({
      sent: true,
      recipient: result.recipient,
      provider: result.provider,
      message: `Order ${existingOrder.order_number} copy emailed to ${result.recipient}!`,
    });
  }

  // Public customer order creation notification: verify authoritative order record in Supabase
  const orderId = sanitizeId(body.orderId);
  const orderNumber = sanitizeId(body.orderNumber);
  if (!orderId || !orderNumber) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'orderId and orderNumber are required.' });
  }

  const orderRow = await fetchOrderRecordWithRetry(orderId, orderNumber);
  if (!orderRow) {
    return res.status(404).json({
      sent: false,
      error: 'ORDER_NOT_FOUND',
      message: 'Matching order not found in database.',
    });
  }

  // Guard against replaying very old orders via public trigger
  if (orderRow.created_at) {
    const ageMs = Date.now() - new Date(orderRow.created_at).getTime();
    if (Number.isFinite(ageMs) && ageMs > 24 * 60 * 60 * 1000) {
      return res.status(400).json({
        sent: false,
        error: 'ORDER_EXPIRED',
        message: 'Public notification window elapsed for this order.',
      });
    }
  }

  const result = await sendOrderNotificationEmail(orderRow, 'new_order');
  return res.status(200).json({
    sent: result.sent,
    skipped: Boolean(result.skipped),
    recipient: result.recipient,
    provider: result.provider,
    reason: result.reason,
  });
}
