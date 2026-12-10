import nodemailer from 'nodemailer';

export const DEFAULT_ORDER_NOTIFICATION_EMAIL = 'delightfuljuicess@gmail.com';

export type EmailNotificationTrigger = 'new_order' | 'payment_confirmed' | 'test_notification';

export interface OrderRecordForEmail {
  id: string;
  order_number: string;
  customer_name: string;
  customer_email?: string | null;
  customer_phone: string;
  delivery_method: string;
  delivery_address: string;
  delivery_date?: string | null;
  delivery_time_slot?: string | null;
  notes?: string | null;
  items: Array<{
    productId?: string;
    productName?: string;
    size?: string;
    sizeLabel?: string;
    unitPrice?: number;
    quantity?: number;
    totalPrice?: number;
  }>;
  subtotal: number | string;
  delivery_fee?: number | string | null;
  total: number | string;
  payment_method: string;
  payment_status?: string | null;
  status?: string | null;
  created_at?: string | null;
}

export interface EmailTransportStatus {
  configured: boolean;
  provider: 'smtp' | 'resend' | 'none';
  recipient: string;
  fromAddress: string;
  smtpHost: string;
}

// In-memory idempotency guard so duplicate webhook deliveries or retries do not spam duplicate emails
const RECENT_NOTIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const recentNotifications = new Map<string, number>();

function pruneNotificationCache() {
  const now = Date.now();
  for (const [key, ts] of recentNotifications.entries()) {
    if (now - ts > RECENT_NOTIFICATION_TTL_MS) {
      recentNotifications.delete(key);
    }
  }
  if (recentNotifications.size > 2000) {
    recentNotifications.clear();
  }
}

export function hasRecentlyNotified(orderId: string, trigger: EmailNotificationTrigger): boolean {
  pruneNotificationCache();
  return recentNotifications.has(`${orderId}:${trigger}`);
}

export function markRecentlyNotified(orderId: string, trigger: EmailNotificationTrigger): void {
  pruneNotificationCache();
  recentNotifications.set(`${orderId}:${trigger}`, Date.now());
}

export function getOrderNotificationRecipient(): string {
  const raw = (process.env.ORDER_NOTIFICATION_EMAIL || DEFAULT_ORDER_NOTIFICATION_EMAIL).trim();
  return raw || DEFAULT_ORDER_NOTIFICATION_EMAIL;
}

function getSmtpConfig() {
  const user = (process.env.SMTP_USER || '').trim();
  const rawPass = (process.env.SMTP_PASS || '').trim();
  const host = (process.env.SMTP_HOST || (user ? 'smtp.gmail.com' : '')).trim();
  const pass =
    host.toLowerCase().includes('gmail') && /^[a-zA-Z]{4}(?:\s+[a-zA-Z]{4}){3}$/.test(rawPass)
      ? rawPass.replace(/\s+/g, '')
      : rawPass;
  const port = Number(process.env.SMTP_PORT || '465') || 465;
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE === 'true'
    : port === 465;

  return {
    configured: Boolean(host && user && pass),
    host,
    port,
    secure,
    user,
    pass,
  };
}

function getResendConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  return {
    configured: Boolean(apiKey),
    apiKey,
  };
}

export function getEmailTransportStatus(): EmailTransportStatus {
  const recipient = getOrderNotificationRecipient();
  const smtp = getSmtpConfig();
  const resend = getResendConfig();
  const explicitFrom = (process.env.ORDER_EMAIL_FROM || '').trim();

  if (smtp.configured) {
    return {
      configured: true,
      provider: 'smtp',
      recipient,
      fromAddress: explicitFrom || `Delightful Juices Orders <${smtp.user}>`,
      smtpHost: smtp.host,
    };
  }

  if (resend.configured) {
    return {
      configured: true,
      provider: 'resend',
      recipient,
      fromAddress: explicitFrom || 'Delightful Juices Orders <onboarding@resend.dev>',
      smtpHost: 'api.resend.com',
    };
  }

  return {
    configured: false,
    provider: 'none',
    recipient,
    fromAddress: explicitFrom || recipient,
    smtpHost: smtp.host || 'smtp.gmail.com',
  };
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeReplyToEmail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.replace(/[\r\n]/g, '').trim();
  if (!clean || clean.length > 160) return undefined;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return undefined;
  return clean;
}

function formatCurrency(val: unknown): string {
  const num = Number(val);
  return Number.isFinite(num) ? `$${num.toFixed(2)}` : '$0.00';
}

function formatPaymentMethodLabel(method: string, notes?: string | null): string {
  if (String(notes || '').includes('[Payment Method: Check Payment]')) {
    return 'Check Payment';
  }
  switch (method) {
    case 'stripe_card':
      return 'Credit / Debit Card (Stripe)';
    case 'zelle':
      return 'Zelle Transfer';
    case 'cash_on_delivery':
      return 'Cash on Delivery / Pickup';
    case 'card_at_pickup':
      return 'Card / Invoice at Pickup';
    case 'whatsapp_order':
      return 'WhatsApp Order / Invoice';
    case 'check_payment':
      return 'Check Payment';
    default:
      return method.replace(/_/g, ' ');
  }
}

function formatDeliveryMethodLabel(method: string): string {
  switch (method) {
    case 'pickup':
      return 'Quakertown Kitchen Pickup';
    case 'local_delivery':
      return 'Local / Regional Delivery';
    case 'shipping':
      return 'Shipping';
    default:
      return method.replace(/_/g, ' ');
  }
}

export function buildOrderEmailPayload(
  order: OrderRecordForEmail,
  trigger: EmailNotificationTrigger
): { subject: string; html: string; text: string; replyTo?: string } {
  const items = Array.isArray(order.items) ? order.items : [];
  const isWholesale =
    items.some((it) => String(it.productId || '').startsWith('wholesale-')) ||
    String(order.notes || '').includes('Wholesale Delivery Zone');

  const orderTypeLabel = isWholesale ? 'Wholesale Order' : 'Retail Order';
  const totalFormatted = formatCurrency(order.total);
  const subtotalFormatted = formatCurrency(order.subtotal);
  const deliveryFeeNum = Number(order.delivery_fee || 0);
  const deliveryFeeFormatted = formatCurrency(deliveryFeeNum);
  const paymentLabel = formatPaymentMethodLabel(
    String(order.payment_method || 'pending'),
    order.notes
  );
  const isCheckPayment =
    paymentLabel === 'Check Payment' || order.payment_method === 'check_payment';
  const regularInvoiceTotal = Number(order.subtotal || 0) + deliveryFeeNum;
  const isZeroedCheckCoupon =
    isCheckPayment && Number(order.total || 0) === 0 && regularInvoiceTotal > 0;
  const deliveryLabel = formatDeliveryMethodLabel(String(order.delivery_method || 'local_delivery'));
  const paymentStatus = String(order.payment_status || 'pending').toUpperCase();
  const orderDate = order.created_at
    ? new Date(order.created_at).toLocaleString('en-US', {
        timeZone: 'America/New_York',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : new Date().toLocaleString('en-US', { timeZone: 'America/New_York' });

  let subject = `New Customer ${orderTypeLabel} ${order.order_number} (${totalFormatted}${
    isCheckPayment ? ' · Check Payment' : ''
  }) — ${order.customer_name}`;
  let bannerTitle = `New ${orderTypeLabel} Received`;
  let bannerColor = '#1B4D2E';

  if (trigger === 'payment_confirmed') {
    subject = `Payment Confirmed: ${order.order_number} (${totalFormatted}) — ${order.customer_name}`;
    bannerTitle = `Stripe Card Payment Confirmed`;
    bannerColor = '#065F46';
  } else if (trigger === 'test_notification') {
    subject = `Delightful Juices — Order Email Notifications Active (${order.order_number})`;
    bannerTitle = `Test Order Email Notification`;
  }

  const itemsHtmlRows = items
    .map((it) => {
      const qty = Number(it.quantity || 1);
      const unitPrice = Number(it.unitPrice || 0);
      const lineTotal = Number(it.totalPrice ?? unitPrice * qty);
      return `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #E5E7EB;font-weight:600;color:#1B4D2E;">
            ${escapeHtml(it.productName || 'Juice Item')}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #E5E7EB;color:#374151;">
            ${escapeHtml(it.sizeLabel || it.size || '-')}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #E5E7EB;text-align:center;font-weight:700;color:#1B4D2E;">
            ${qty}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #E5E7EB;text-align:right;font-weight:700;color:#1B4D2E;">
            ${formatCurrency(lineTotal)}
          </td>
        </tr>
      `;
    })
    .join('');

  const itemsTextRows = items
    .map((it) => {
      const qty = Number(it.quantity || 1);
      const unitPrice = Number(it.unitPrice || 0);
      const lineTotal = Number(it.totalPrice ?? unitPrice * qty);
      return `- ${it.productName || 'Juice Item'} (${it.sizeLabel || it.size || '-'}) x${qty} — ${formatCurrency(lineTotal)}`;
    })
    .join('\n');

  const html = `
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background-color:#FFF8E7;font-family:Arial,Helvetica,sans-serif;color:#1B4D2E;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#FFF8E7;padding:24px 12px;">
      <tr>
        <td align="center">
          <table width="620" cellpadding="0" cellspacing="0" style="max-width:620px;width:100%;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #D1D5DB;">
            <tr>
              <td style="background-color:${bannerColor};padding:22px 24px;color:#FFF8E7;">
                <div style="font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#E1AD01;">
                  DELIGHTFUL JUICES • ${escapeHtml(orderTypeLabel.toUpperCase())}
                </div>
                <h1 style="margin:6px 0 2px 0;font-size:22px;color:#FFFFFF;">
                  ${escapeHtml(bannerTitle)}
                </h1>
                <div style="font-size:13px;color:#FFF8E7;opacity:0.9;">
                  Order Reference: <strong>${escapeHtml(order.order_number)}</strong> • ${escapeHtml(orderDate)} ET
                </div>
              </td>
            </tr>

            <tr>
              <td style="padding:22px 24px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#FFF8E7;border:1px solid #E5E7EB;border-radius:12px;padding:14px;margin-bottom:18px;">
                  <tr>
                    <td style="padding:4px 8px;font-size:13px;">
                      <strong style="color:#1B4D2E;">Customer:</strong> ${escapeHtml(order.customer_name)}<br/>
                      <strong style="color:#1B4D2E;">Phone:</strong> ${escapeHtml(order.customer_phone)}<br/>
                      <strong style="color:#1B4D2E;">Email:</strong> ${escapeHtml(order.customer_email || 'Not provided')}
                    </td>
                    <td style="padding:4px 8px;font-size:13px;text-align:right;vertical-align:top;">
                      <div style="font-size:11px;text-transform:uppercase;color:#6B7280;font-weight:bold;">Order Total</div>
                      <div style="font-size:24px;font-weight:800;color:#1B4D2E;">${escapeHtml(totalFormatted)}</div>
                      <div style="font-size:11px;font-weight:bold;color:#065F46;">
                        ${escapeHtml(paymentLabel)} (${escapeHtml(paymentStatus)})
                      </div>
                    </td>
                  </tr>
                </table>

                <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:18px;font-size:13px;">
                  <tr>
                    <td style="padding:10px 12px;background-color:#F9FAFB;border:1px solid #E5E7EB;border-radius:10px;">
                      <div><strong>Receiving Method:</strong> ${escapeHtml(deliveryLabel)}</div>
                      <div><strong>Address:</strong> ${escapeHtml(order.delivery_address)}</div>
                      ${order.delivery_time_slot ? `<div><strong>Window / Radius:</strong> ${escapeHtml(order.delivery_time_slot)}</div>` : ''}
                      ${order.delivery_date ? `<div><strong>Delivery Date:</strong> ${escapeHtml(order.delivery_date)}</div>` : ''}
                      ${order.notes ? `<div><strong>Customer Notes:</strong> ${escapeHtml(order.notes)}</div>` : ''}
                    </td>
                  </tr>
                </table>

                <h2 style="margin:0 0 8px 0;font-size:14px;text-transform:uppercase;letter-spacing:0.8px;color:#1B4D2E;">
                  Items Ordered
                </h2>
                <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;border:1px solid #E5E7EB;border-radius:10px;overflow:hidden;">
                  <thead>
                    <tr style="background-color:#1B4D2E;color:#FFF8E7;">
                      <th align="left" style="padding:10px 12px;font-size:12px;">Product</th>
                      <th align="left" style="padding:10px 12px;font-size:12px;">Size / Pack</th>
                      <th align="center" style="padding:10px 12px;font-size:12px;">Qty</th>
                      <th align="right" style="padding:10px 12px;font-size:12px;">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${itemsHtmlRows}
                  </tbody>
                </table>

                <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;font-size:13px;">
                  <tr>
                    <td align="right" style="padding:3px 0;color:#4B5563;">Subtotal:</td>
                    <td align="right" width="110" style="padding:3px 0;font-weight:700;">${escapeHtml(subtotalFormatted)}</td>
                  </tr>
                  <tr>
                    <td align="right" style="padding:3px 0;color:#4B5563;">Delivery Fee:</td>
                    <td align="right" width="110" style="padding:3px 0;font-weight:700;">${deliveryFeeNum > 0 ? escapeHtml(deliveryFeeFormatted) : '$0.00'}</td>
                  </tr>
                  ${
                    isZeroedCheckCoupon
                      ? `
                  <tr>
                    <td align="right" style="padding:3px 0;color:#065F46;font-weight:700;">Check Payment Coupon Discount:</td>
                    <td align="right" width="110" style="padding:3px 0;color:#065F46;font-weight:700;">-${escapeHtml(
                      formatCurrency(regularInvoiceTotal)
                    )}</td>
                  </tr>`
                      : ''
                  }
                  <tr>
                    <td align="right" style="padding:8px 0 0 0;font-size:15px;font-weight:800;color:#1B4D2E;border-top:2px solid #1B4D2E;">Total:</td>
                    <td align="right" width="110" style="padding:8px 0 0 0;font-size:15px;font-weight:800;color:#1B4D2E;border-top:2px solid #1B4D2E;">${escapeHtml(totalFormatted)}</td>
                  </tr>
                  ${
                    isZeroedCheckCoupon
                      ? `
                  <tr>
                    <td align="right" style="padding:6px 0 0 0;font-size:12px;font-weight:700;color:#1B4D2E;">Regular Invoice (Collect by Cheque):</td>
                    <td align="right" width="110" style="padding:6px 0 0 0;font-size:12px;font-weight:800;color:#1B4D2E;">${escapeHtml(
                      formatCurrency(regularInvoiceTotal)
                    )}</td>
                  </tr>`
                      : ''
                  }
                </table>
              </td>
            </tr>

            <tr>
              <td style="background-color:#12351F;padding:14px 24px;text-align:center;font-size:12px;color:#FFF8E7;">
                Delightful Juices • 500 W Broad St, Quakertown, PA 18951 •
                <a href="https://www.delightfuljuices.com/admin" style="color:#E1AD01;font-weight:bold;text-decoration:none;">
                  Open Admin Dashboard
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
  `.trim();

  const text = [
    `${bannerTitle} — ${order.order_number}`,
    `Type: ${orderTypeLabel}`,
    `Date: ${orderDate} ET`,
    ``,
    `Customer: ${order.customer_name}`,
    `Phone: ${order.customer_phone}`,
    `Email: ${order.customer_email || 'Not provided'}`,
    ``,
    `Receiving Method: ${deliveryLabel}`,
    `Address: ${order.delivery_address}`,
    order.delivery_time_slot ? `Window / Radius: ${order.delivery_time_slot}` : '',
    order.delivery_date ? `Delivery Date: ${order.delivery_date}` : '',
    order.notes ? `Notes: ${order.notes}` : '',
    ``,
    `Items:`,
    itemsTextRows,
    ``,
    `Subtotal: ${subtotalFormatted}`,
    `Delivery Fee: ${deliveryFeeFormatted}`,
    isZeroedCheckCoupon ? `Check Payment Coupon Discount: -${formatCurrency(regularInvoiceTotal)}` : '',
    `Total: ${totalFormatted}`,
    isZeroedCheckCoupon ? `Regular Invoice (Collect by Cheque): ${formatCurrency(regularInvoiceTotal)}` : '',
    `Payment Method: ${paymentLabel} (${paymentStatus})`,
    ``,
    `Manage in Admin CMS: https://www.delightfuljuices.com/admin`,
  ]
    .filter((line) => line !== undefined && line !== '')
    .join('\n');

  return {
    subject,
    html,
    text,
    replyTo: sanitizeReplyToEmail(order.customer_email),
  };
}

export async function sendOrderNotificationEmail(
  order: OrderRecordForEmail,
  trigger: EmailNotificationTrigger,
  options?: { force?: boolean }
): Promise<{
  sent: boolean;
  skipped?: boolean;
  provider: 'smtp' | 'resend' | 'none';
  recipient: string;
  reason?: string;
  error?: string;
}> {
  const status = getEmailTransportStatus();
  if (!status.configured) {
    return {
      sent: false,
      skipped: true,
      provider: 'none',
      recipient: status.recipient,
      reason: 'EMAIL_NOT_CONFIGURED',
    };
  }

  if (!options?.force && trigger !== 'test_notification' && hasRecentlyNotified(order.id, trigger)) {
    return {
      sent: false,
      skipped: true,
      provider: status.provider,
      recipient: status.recipient,
      reason: 'ALREADY_NOTIFIED',
    };
  }

  const { subject, html, text, replyTo } = buildOrderEmailPayload(order, trigger);
  const smtp = getSmtpConfig();
  const resend = getResendConfig();

  if (smtp.configured) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
      });

      await transporter.sendMail({
        from: status.fromAddress,
        to: status.recipient,
        replyTo,
        subject,
        text,
        html,
      });

      if (trigger !== 'test_notification') {
        markRecentlyNotified(order.id, trigger);
      }

      return {
        sent: true,
        provider: 'smtp',
        recipient: status.recipient,
      };
    } catch (smtpErr: any) {
      if (!resend.configured) {
        return {
          sent: false,
          provider: 'smtp',
          recipient: status.recipient,
          error: smtpErr?.message || 'SMTP delivery failed.',
        };
      }
      console.warn('SMTP order notification failed, falling back to Resend:', smtpErr?.message);
    }
  }

  if (resend.configured) {
    try {
      const explicitFrom = (process.env.ORDER_EMAIL_FROM || '').trim();
      const fromHeader = explicitFrom || 'Delightful Juices Orders <onboarding@resend.dev>';
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resend.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromHeader,
          to: [status.recipient],
          reply_to: replyTo,
          subject,
          html,
          text,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        return {
          sent: false,
          provider: 'resend',
          recipient: status.recipient,
          error: `Resend rejected email (${response.status}): ${errBody || response.statusText}`,
        };
      }

      if (trigger !== 'test_notification') {
        markRecentlyNotified(order.id, trigger);
      }

      return {
        sent: true,
        provider: 'resend',
        recipient: status.recipient,
      };
    } catch (resendErr: any) {
      return {
        sent: false,
        provider: 'resend',
        recipient: status.recipient,
        error: resendErr?.message || 'Resend API request failed.',
      };
    }
  }

  return {
    sent: false,
    skipped: true,
    provider: 'none',
    recipient: status.recipient,
    reason: 'EMAIL_NOT_CONFIGURED',
  };
}
