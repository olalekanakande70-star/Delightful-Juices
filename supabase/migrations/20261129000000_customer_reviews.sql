-- ==============================================================================
-- DELIGHTFUL JUICES: CUSTOMER REVIEWS & TESTIMONIAL MODERATION (IDEMPOTENT)
-- Stores public client review submissions (always starting as 'pending'),
-- uploaded profile avatars, ratings, and admin approval status.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.reviews (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  avatar_url TEXT DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  review_text TEXT NOT NULL,
  role_or_title TEXT DEFAULT '',
  location TEXT DEFAULT '',
  category_tag TEXT NOT NULL DEFAULT 'Retail Customer',
  product_ordered TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reviews_status ON public.reviews(status);
CREATE INDEX IF NOT EXISTS idx_reviews_created_at ON public.reviews(created_at DESC);

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

-- Public visitors can ONLY read admin-approved reviews
DROP POLICY IF EXISTS "Public read approved reviews" ON public.reviews;
CREATE POLICY "Public read approved reviews"
  ON public.reviews FOR SELECT
  USING (status = 'approved' OR auth.role() = 'authenticated');

-- Public visitors can ONLY submit new reviews with status = 'pending'
DROP POLICY IF EXISTS "Public submit pending reviews" ON public.reviews;
CREATE POLICY "Public submit pending reviews"
  ON public.reviews FOR INSERT
  WITH CHECK (status = 'pending');

-- Authenticated CMS administrators can manage all reviews (approve, reject, edit, delete)
DROP POLICY IF EXISTS "Admin manage all reviews" ON public.reviews;
CREATE POLICY "Admin manage all reviews"
  ON public.reviews FOR ALL
  USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

-- Seed initial approved partner & customer testimonials (preserved if edited/moderated)
INSERT INTO public.reviews (
  id, full_name, avatar_url, rating, review_text, role_or_title, location, category_tag, product_ordered, status, created_at
) VALUES
(
  't-1',
  'Chef Marcus L.',
  '',
  5,
  'We introduced Delightful Juices Zobo and Ginger Mango to our brunch and dinner menus. The vibrant botanical color and balanced natural sweetness have made them top sellers. The wholesale cases arrive fresh every Tuesday without fail.',
  'Executive Chef & Beverage Director',
  'Allentown, PA',
  'Store & Café Wholesale',
  'Zobo & Ginger Mango (16oz & 18oz)',
  'approved',
  '2026-10-18T14:00:00Z'
),
(
  't-2',
  'Amina & Tunde K.',
  '',
  5,
  'Delightful Juices crafted custom monogrammed 12oz bottles of Zobo and dairy-free Tigernut Milk for our wedding reception. Our 180 guests were blown away by the authentic West African heritage flavors. Unbelievably fresh!',
  'Wedding Clients',
  'Bucks County, PA',
  'Wedding & Event',
  'Custom Wedding Favor Bottles (Zobo & Kunu Aya)',
  'approved',
  '2026-10-20T15:30:00Z'
),
(
  't-3',
  'Elena R.',
  '',
  5,
  'The Pure Organic Ginger has completely replaced my afternoon coffee. You can feel the real ginger warmth instantly, and knowing it has zero artificial syrups makes it a staple in my fridge. Fast delivery every week!',
  'Weekly Home Delivery Subscriber',
  'Quakertown, PA',
  'Home Delivery',
  'Pure Ginger & Variety Pack',
  'approved',
  '2026-10-24T11:15:00Z'
),
(
  't-4',
  'David W.',
  '',
  5,
  'We replaced sugary soda cans with Delightful Juices in our tech hub kitchen. The team raves about the Tigernut Milk and Ginger Pineapple elixirs. Healthy, revitalizing, and our employee wellness satisfaction went up noticeably.',
  'Office Operations Manager',
  'Bethlehem, PA',
  'Corporate Wellness',
  'Corporate Fridge Stocking (Bi-Weekly)',
  'approved',
  '2026-10-28T09:45:00Z'
)
ON CONFLICT (id) DO NOTHING;
