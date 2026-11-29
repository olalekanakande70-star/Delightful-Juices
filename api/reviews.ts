import crypto from 'node:crypto';
import {
  getMissingServiceCredentialNames,
  getServiceSupabaseClient,
  requireAdminUser,
} from './_lib/stripeGateway.ts';

type ReviewStatus = 'pending' | 'approved' | 'rejected';

type ReviewCategoryTag =
  | 'Retail Customer'
  | 'Home Delivery'
  | 'Store & Café Wholesale'
  | 'Wedding & Event'
  | 'Corporate Wellness';

const ALLOWED_TAGS: ReviewCategoryTag[] = [
  'Retail Customer',
  'Home Delivery',
  'Store & Café Wholesale',
  'Wedding & Event',
  'Corporate Wellness',
];

const ALLOWED_STATUSES: ReviewStatus[] = ['pending', 'approved', 'rejected'];
const FALLBACK_EVENT_TYPE = '__customer_review__';
const MAX_AVATAR_BYTES = 3 * 1024 * 1024; // 3 MB

function isMissingReviewsTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .*reviews.* does not exist/i.test(msg) ||
    /Could not find the table 'public\.reviews'/i.test(msg)
  );
}

function sanitizeText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function isSafeStoredAvatarUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed.slice(0, 1024);
  }
  if (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function validateAndDecodeAvatarDataUrl(
  rawDataUrl: unknown
): { ok: true; buffer: Buffer; mime: string; ext: string } | { ok: false; error: string } {
  if (typeof rawDataUrl !== 'string' || !rawDataUrl.trim()) {
    return { ok: false, error: 'Invalid profile picture upload.' };
  }
  const match = rawDataUrl
    .trim()
    .match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return {
      ok: false,
      error: 'Profile picture must be a valid JPEG, PNG, WebP, or GIF image.',
    };
  }

  const claimedMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Payload = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Payload, 'base64');

  if (!buffer.length || buffer.length > MAX_AVATAR_BYTES) {
    return {
      ok: false,
      error: 'Profile picture must be under 3 MB.',
    };
  }

  // Verify actual binary magic bytes so disguised HTML/SVG payloads are rejected
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isGif =
    buffer.length >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buffer.subarray(0, 6).toString('ascii') === 'GIF89a');
  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (claimedMime === 'image/jpeg' && isJpeg) {
    return { ok: true, buffer, mime: 'image/jpeg', ext: 'jpg' };
  }
  if (claimedMime === 'image/png' && isPng) {
    return { ok: true, buffer, mime: 'image/png', ext: 'png' };
  }
  if (claimedMime === 'image/gif' && isGif) {
    return { ok: true, buffer, mime: 'image/gif', ext: 'gif' };
  }
  if (claimedMime === 'image/webp' && isWebp) {
    return { ok: true, buffer, mime: 'image/webp', ext: 'webp' };
  }

  return {
    ok: false,
    error: 'Uploaded file signature does not match an allowed JPEG, PNG, WebP, or GIF image.',
  };
}

function mapReviewRow(row: any, includeAdminFields: boolean) {
  const base = {
    id: String(row.id),
    fullName: String(row.full_name || 'Verified Customer'),
    avatarUrl: isSafeStoredAvatarUrl(row.avatar_url),
    rating: Math.min(5, Math.max(1, Math.round(Number(row.rating) || 5))),
    reviewText: String(row.review_text || ''),
    roleOrTitle: String(row.role_or_title || ''),
    location: String(row.location || ''),
    categoryTag: ALLOWED_TAGS.includes(row.category_tag)
      ? (row.category_tag as ReviewCategoryTag)
      : 'Retail Customer',
    productOrdered: String(row.product_ordered || ''),
    status: ALLOWED_STATUSES.includes(row.status) ? (row.status as ReviewStatus) : 'pending',
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };

  if (includeAdminFields) {
    return {
      ...base,
      adminNote: row.admin_note ? String(row.admin_note) : '',
    };
  }
  return base;
}

function mapFallbackInquiryRow(row: any, includeAdminFields: boolean) {
  let meta: any = {};
  try {
    meta = typeof row.message === 'string' ? JSON.parse(row.message) : row.message || {};
  } catch {
    meta = {};
  }
  const status: ReviewStatus = ALLOWED_STATUSES.includes(meta.status)
    ? meta.status
    : row.status === 'booked'
    ? 'approved'
    : row.status === 'declined'
    ? 'rejected'
    : 'pending';

  const mapped = {
    id: String(row.id),
    fullName: String(row.full_name || meta.fullName || 'Verified Customer'),
    avatarUrl: isSafeStoredAvatarUrl(meta.avatarUrl),
    rating: Math.min(5, Math.max(1, Math.round(Number(meta.rating ?? row.guest_count) || 5))),
    reviewText: String(meta.reviewText || ''),
    roleOrTitle: String(meta.roleOrTitle || ''),
    location: String(row.event_location || meta.location || ''),
    categoryTag: ALLOWED_TAGS.includes(meta.categoryTag)
      ? (meta.categoryTag as ReviewCategoryTag)
      : 'Retail Customer',
    productOrdered: String(meta.productOrdered || row.budget_range || ''),
    status,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: meta.updatedAt ? String(meta.updatedAt) : undefined,
  };

  if (includeAdminFields) {
    return {
      ...mapped,
      adminNote: meta.adminNote ? String(meta.adminNote) : '',
    };
  }
  return mapped;
}

async function readAllFallbackReviews(supabase: NonNullable<ReturnType<typeof getServiceSupabaseClient>>) {
  const { data, error } = await supabase
    .from('event_inquiries')
    .select('*')
    .eq('event_type', FALLBACK_EVENT_TYPE)
    .order('created_at', { ascending: false });

  if (error || !Array.isArray(data)) {
    return [];
  }
  return data;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');

  const supabase = getServiceSupabaseClient();
  if (!supabase) {
    const missing = getMissingServiceCredentialNames();
    return res.status(503).json({
      error: 'SERVICE_UNAVAILABLE',
      message: `Server database credentials missing (${missing.join(', ')}).`,
    });
  }

  // GET /api/reviews (public: approved only; ?scope=admin: all statuses for authenticated admin)
  if (req.method === 'GET') {
    const scope = String(req.query?.scope || '').toLowerCase();
    const isAdminScope = scope === 'admin';

    if (isAdminScope) {
      const auth = await requireAdminUser(req);
      if (!auth.authorized) {
        return res.status(auth.statusCode).json({ error: 'UNAUTHORIZED', message: auth.error });
      }
    }

    let query = supabase
      .from('reviews')
      .select('*')
      .order('created_at', { ascending: false });

    if (!isAdminScope) {
      query = query.eq('status', 'approved');
    }

    const { data, error } = await query;

    if (!error) {
      const mapped = (data || []).map((row: any) => mapReviewRow(row, isAdminScope));
      return res.status(200).json({
        reviews: isAdminScope ? mapped : mapped.filter((r) => r.status === 'approved'),
        tableExists: true,
      });
    }

    if (isMissingReviewsTableError(error)) {
      const fallbackRows = await readAllFallbackReviews(supabase);
      const mapped = fallbackRows.map((row: any) => mapFallbackInquiryRow(row, isAdminScope));
      return res.status(200).json({
        reviews: isAdminScope ? mapped : mapped.filter((r) => r.status === 'approved'),
        tableExists: false,
      });
    }

    return res.status(500).json({ error: 'DB_ERROR', message: error.message });
  }

  // POST /api/reviews — Public client review submission (ALWAYS created as 'pending')
  if (req.method === 'POST') {
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    const fullName = sanitizeText(body.fullName, 100);
    const reviewText = sanitizeText(body.reviewText, 1500);
    const roleOrTitle = sanitizeText(body.roleOrTitle, 100);
    const location = sanitizeText(body.location, 100);
    const productOrdered = sanitizeText(body.productOrdered, 120);
    const rawRating = Number(body.rating);
    const rating = Number.isFinite(rawRating) ? Math.round(rawRating) : 0;
    const categoryTag: ReviewCategoryTag = ALLOWED_TAGS.includes(body.categoryTag)
      ? body.categoryTag
      : 'Retail Customer';

    if (!fullName || fullName.length < 2) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Please enter your full name (at least 2 characters).',
      });
    }

    if (rating < 1 || rating > 5) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Please select a star rating between 1 and 5.',
      });
    }

    if (!reviewText || reviewText.length < 10) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Please share at least 10 characters in your review.',
      });
    }

    // Handle optional uploaded profile picture securely
    let storedAvatarUrl = '';
    if (body.avatarDataUrl) {
      const decoded = validateAndDecodeAvatarDataUrl(body.avatarDataUrl);
      if (decoded.ok === false) {
        return res.status(400).json({
          error: 'INVALID_AVATAR',
          message: decoded.error,
        });
      }

      const fileName = `reviews/${crypto.randomUUID()}.${decoded.ext}`;
      const { data: uploadData, error: uploadErr } = await supabase.storage
        .from('delightful_assets')
        .upload(fileName, decoded.buffer, {
          contentType: decoded.mime,
          cacheControl: '3600',
          upsert: false,
        });

      if (!uploadErr && uploadData?.path) {
        const { data: publicData } = supabase.storage
          .from('delightful_assets')
          .getPublicUrl(uploadData.path);
        if (publicData?.publicUrl) {
          storedAvatarUrl = publicData.publicUrl;
        }
      }

      // If storage upload wasn't available, store validated compact data URI only if small (<= 250KB)
      if (!storedAvatarUrl && decoded.buffer.length <= 250 * 1024) {
        storedAvatarUrl = `data:${decoded.mime};base64,${decoded.buffer.toString('base64')}`;
      } else if (!storedAvatarUrl) {
        return res.status(500).json({
          error: 'AVATAR_UPLOAD_FAILED',
          message:
            uploadErr?.message || 'Unable to store uploaded profile picture. Please try a smaller image.',
        });
      }
    }

    const reviewId = `rev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const nowIso = new Date().toISOString();

    const insertRow = {
      id: reviewId,
      full_name: fullName,
      avatar_url: storedAvatarUrl,
      rating,
      review_text: reviewText,
      role_or_title: roleOrTitle,
      location,
      category_tag: categoryTag,
      product_ordered: productOrdered,
      status: 'pending' as ReviewStatus, // Always pending on client submission
      admin_note: '',
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { error: insertErr } = await supabase.from('reviews').insert([insertRow]);

    if (!insertErr) {
      return res.status(201).json({
        success: true,
        review: mapReviewRow(insertRow, false),
        message: 'Thank you! Your review has been submitted and is awaiting approval.',
      });
    }

    if (isMissingReviewsTableError(insertErr)) {
      const metaPayload = {
        fullName,
        avatarUrl: storedAvatarUrl,
        rating,
        reviewText,
        roleOrTitle,
        location,
        categoryTag,
        productOrdered,
        status: 'pending',
        adminNote: '',
        updatedAt: nowIso,
      };
      const fallbackRow = {
        id: reviewId,
        full_name: fullName,
        email: 'review-submission@delightfuljuices.local',
        phone: 'N/A',
        event_type: FALLBACK_EVENT_TYPE,
        event_date: nowIso.slice(0, 10),
        guest_count: rating,
        event_location: location,
        bottle_sizes_needed: [],
        selected_flavors: productOrdered ? [productOrdered] : [],
        custom_labeling_needed: false,
        budget_range: productOrdered,
        message: JSON.stringify(metaPayload),
        status: 'new',
        created_at: nowIso,
      };

      const { error: fallbackErr } = await supabase.from('event_inquiries').insert([fallbackRow]);
      if (fallbackErr) {
        return res.status(500).json({ error: 'DB_ERROR', message: fallbackErr.message });
      }

      return res.status(201).json({
        success: true,
        review: mapFallbackInquiryRow(fallbackRow, false),
        message: 'Thank you! Your review has been submitted and is awaiting approval.',
      });
    }

    return res.status(500).json({ error: 'DB_ERROR', message: insertErr.message });
  }

  // Admin-only mutations (PATCH / DELETE)
  const auth = await requireAdminUser(req);
  if (!auth.authorized) {
    return res.status(auth.statusCode).json({ error: 'UNAUTHORIZED', message: auth.error });
  }

  if (req.method === 'PATCH') {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const id = sanitizeText(body.id, 120);
    const nextStatus = body.status as ReviewStatus;
    const adminNote =
      typeof body.adminNote === 'string' ? sanitizeText(body.adminNote, 400) : undefined;

    if (!id) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Review ID is required.' });
    }
    if (!ALLOWED_STATUSES.includes(nextStatus)) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Invalid status. Must be pending, approved, or rejected.',
      });
    }

    const nowIso = new Date().toISOString();
    const updatePatch: Record<string, any> = {
      status: nextStatus,
      updated_at: nowIso,
    };
    if (adminNote !== undefined) {
      updatePatch.admin_note = adminNote;
    }

    const { data, error } = await supabase
      .from('reviews')
      .update(updatePatch)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (!error && data) {
      return res.status(200).json({
        success: true,
        review: mapReviewRow(data, true),
      });
    }

    if (isMissingReviewsTableError(error)) {
      const { data: existingRow, error: fetchErr } = await supabase
        .from('event_inquiries')
        .select('*')
        .eq('id', id)
        .eq('event_type', FALLBACK_EVENT_TYPE)
        .maybeSingle();

      if (fetchErr || !existingRow) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Review not found.' });
      }

      let meta: any = {};
      try {
        meta =
          typeof existingRow.message === 'string'
            ? JSON.parse(existingRow.message)
            : existingRow.message || {};
      } catch {
        meta = {};
      }
      meta.status = nextStatus;
      meta.updatedAt = nowIso;
      if (adminNote !== undefined) {
        meta.adminNote = adminNote;
      }

      const inquiryStatus =
        nextStatus === 'approved' ? 'booked' : nextStatus === 'rejected' ? 'declined' : 'new';

      const { data: updatedRow, error: updateErr } = await supabase
        .from('event_inquiries')
        .update({
          status: inquiryStatus,
          message: JSON.stringify(meta),
        })
        .eq('id', id)
        .select()
        .single();

      if (updateErr) {
        return res.status(500).json({ error: 'DB_ERROR', message: updateErr.message });
      }

      return res.status(200).json({
        success: true,
        review: mapFallbackInquiryRow(updatedRow, true),
      });
    }

    if (error) {
      return res.status(500).json({ error: 'DB_ERROR', message: error.message });
    }
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Review not found.' });
  }

  if (req.method === 'DELETE') {
    const id = sanitizeText(req.query?.id || req.body?.id, 120);
    if (!id) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Review ID is required.' });
    }

    const { error } = await supabase.from('reviews').delete().eq('id', id);
    if (!error) {
      return res.status(200).json({ success: true, id });
    }

    if (isMissingReviewsTableError(error)) {
      const { error: fbErr } = await supabase
        .from('event_inquiries')
        .delete()
        .eq('id', id)
        .eq('event_type', FALLBACK_EVENT_TYPE);

      if (fbErr) {
        return res.status(500).json({ error: 'DB_ERROR', message: fbErr.message });
      }
      return res.status(200).json({ success: true, id });
    }

    return res.status(500).json({ error: 'DB_ERROR', message: error.message });
  }

  return res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' });
}
