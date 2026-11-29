import React, { useState, useEffect, useRef } from 'react';
import {
  Star,
  Quote,
  Sparkles,
  HelpCircle,
  ArrowRight,
  CheckCircle2,
  MessageSquarePlus,
  X,
  Upload,
  User,
  Trash2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { CustomerReview, ReviewCategoryTag, SiteContent } from '../types';
import { dataRepo } from '../lib/storage';

interface TestimonialsSectionProps {
  content: SiteContent;
  onNavigate?: (href: string) => void;
}

const REVIEW_TAGS: ReviewCategoryTag[] = [
  'Retail Customer',
  'Home Delivery',
  'Store & Café Wholesale',
  'Wedding & Event',
  'Corporate Wellness',
];

const PRODUCT_SUGGESTIONS = [
  'Zobo (Hibiscus / Sorrel)',
  'Tigernut Milk (Kunu Aya)',
  'Pure Ginger Elixir',
  'Ginger Mango',
  'Ginger Pineapple',
  'Ginger Lychee',
  '12-Pack Commercial Case',
  'Custom Event / Wedding Pouches',
];

function isSafeAvatarSrc(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/assets/') ||
    /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  );
}

function getInitials(name: string): string {
  const parts = (name || 'DJ').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'DJ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

async function compressAvatarFile(file: File): Promise<string> {
  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedTypes.includes(file.type.toLowerCase())) {
    throw new Error('Please upload a JPEG, PNG, WebP, or GIF image.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Image file must be under 8 MB.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });

  // Preserve animated GIFs directly if compact
  if (file.type.toLowerCase() === 'image/gif' && file.size <= 1.5 * 1024 * 1024) {
    return rawDataUrl;
  }

  // Resize & compress onto an offscreen canvas so mobile camera photos upload fast
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const imageEl = new Image();
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(new Error('Could not process image file.'));
      imageEl.src = rawDataUrl;
    });

    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || maxDim) * scale));
    const height = Math.max(1, Math.round((img.height || maxDim) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawDataUrl;

    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.84);
  } catch {
    return rawDataUrl;
  }
}

export const TestimonialsSection: React.FC<TestimonialsSectionProps> = ({
  onNavigate,
}) => {
  const [reviews, setReviews] = useState<CustomerReview[]>(() => dataRepo.getApprovedReviews());
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Submission form state
  const [fullName, setFullName] = useState('');
  const [avatarDataUrl, setAvatarDataUrl] = useState('');
  const [avatarFileName, setAvatarFileName] = useState('');
  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [reviewText, setReviewText] = useState('');
  const [categoryTag, setCategoryTag] = useState<ReviewCategoryTag>('Retail Customer');
  const [roleOrTitle, setRoleOrTitle] = useState('');
  const [location, setLocation] = useState('');
  const [productOrdered, setProductOrdered] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setReviews(dataRepo.getApprovedReviews());
    const unsub = dataRepo.subscribe(() => {
      setReviews(dataRepo.getApprovedReviews());
    });
    return unsub;
  }, []);

  const handleFaqNavigation = () => {
    if (onNavigate) {
      onNavigate('/delivery-information');
    } else if (typeof window !== 'undefined') {
      window.location.href = '/delivery-information';
    }
  };

  const resetForm = () => {
    setFullName('');
    setAvatarDataUrl('');
    setAvatarFileName('');
    setRating(5);
    setHoverRating(0);
    setReviewText('');
    setCategoryTag('Retail Customer');
    setRoleOrTitle('');
    setLocation('');
    setProductOrdered('');
    setFormError(null);
  };

  const openReviewModal = () => {
    setFormError(null);
    setSubmitSuccess(null);
    setIsModalOpen(true);
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);

    try {
      const processed = await compressAvatarFile(file);
      setAvatarDataUrl(processed);
      setAvatarFileName(file.name);
    } catch (err: any) {
      setFormError(err?.message || 'Unable to process selected picture.');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanName = fullName.trim();
    const cleanText = reviewText.trim();

    if (cleanName.length < 2) {
      setFormError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (rating < 1 || rating > 5) {
      setFormError('Please select a star rating between 1 and 5.');
      return;
    }
    if (cleanText.length < 10) {
      setFormError('Please write at least 10 characters about your experience.');
      return;
    }

    setIsSubmitting(true);
    const res = await dataRepo.submitCustomerReview({
      fullName: cleanName,
      avatarDataUrl: avatarDataUrl || undefined,
      rating,
      reviewText: cleanText,
      categoryTag,
      roleOrTitle: roleOrTitle.trim() || undefined,
      location: location.trim() || undefined,
      productOrdered: productOrdered.trim() || undefined,
    });
    setIsSubmitting(false);

    if (!res.success) {
      setFormError(res.error || 'Could not submit your review. Please try again.');
      return;
    }

    resetForm();
    setSubmitSuccess(
      'Thank you for sharing your feedback! Your review has been received with Pending status and will appear here once approved by our team.'
    );
  };

  const activeStars = hoverRating || rating;
  const ratingLabels: Record<number, string> = {
    1: '1 Star — Needs Improvement',
    2: '2 Stars — Fair',
    3: '3 Stars — Good',
    4: '4 Stars — Very Good',
    5: '5 Stars — Exceptional!',
  };

  return (
    <section id="testimonials" className="py-20 bg-white border-t border-[#1B4D2E]/10 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div className="max-w-2xl space-y-3">
            <div className="inline-flex items-center space-x-2 text-xs font-extrabold uppercase tracking-[0.18em] text-[#1B4D2E] border-l-2 border-[#E1AD01] pl-3">
              <Sparkles className="w-3.5 h-3.5 text-[#E1AD01]" />
              <span>WHAT OUR PARTNERS &amp; CUSTOMERS SAY</span>
            </div>

            <h2 className="font-display font-extrabold text-3xl sm:text-4xl lg:text-5xl text-[#1B4D2E] tracking-tight">
              Loved by Restaurants, Hosts &amp; Families
            </h2>

            <p className="text-sm sm:text-base text-[#1B4D2E]/80 leading-relaxed">
              Read how stores, restaurants, celebration hosts, and everyday wellness enthusiasts across Pennsylvania experience{' '}
              <strong className="text-[#1B4D2E]">Delightful Juices</strong>.
            </p>
          </div>

          {/* Action Buttons: Prominent Send a Review + Ask a Question */}
          <div className="shrink-0 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={openReviewModal}
              className="inline-flex items-center space-x-2 bg-[#1B4D2E] hover:bg-[#143822] text-[#FFF8E7] font-extrabold text-xs sm:text-sm px-5 py-3 rounded-xl transition-all shadow-md hover:shadow-lg cursor-pointer group"
            >
              <MessageSquarePlus className="w-4 h-4 text-[#E1AD01]" />
              <span>Send a Review</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#E1AD01] group-hover:translate-x-0.5 transition-transform" />
            </button>

            <button
              type="button"
              onClick={handleFaqNavigation}
              className="inline-flex items-center space-x-2 bg-[#FFF8E7] hover:bg-[#1B4D2E] text-[#1B4D2E] hover:text-[#FFF8E7] border border-[#1B4D2E]/25 hover:border-[#1B4D2E] font-bold text-xs sm:text-sm px-4 py-3 rounded-xl transition-all shadow-2xs hover:shadow-xs cursor-pointer group"
            >
              <HelpCircle className="w-4 h-4 text-[#E1AD01]" />
              <span>Ask a Question</span>
            </button>
          </div>
        </div>

        {/* Approved Testimonial Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {reviews.map((t) => {
            const safeAvatar = isSafeAvatarSrc(t.avatarUrl);
            const subtitleParts = [t.roleOrTitle, t.location].filter(Boolean);
            return (
              <div
                key={t.id}
                className="bg-[#FFF8E7] rounded-3xl p-6 sm:p-7 border border-[#1B4D2E]/15 flex flex-col justify-between hover:border-[#E1AD01] hover:shadow-lg transition-all duration-200 group"
              >
                <div className="space-y-4">
                  {/* Tag & Rating */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#1B4D2E] bg-white border border-[#1B4D2E]/15 px-2.5 py-1 rounded-md truncate">
                      {t.categoryTag}
                    </span>
                    <div
                      className="flex items-center space-x-0.5 text-[#E1AD01] shrink-0"
                      aria-label={`${t.rating} out of 5 stars`}
                    >
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-3.5 h-3.5 ${
                            i < t.rating ? 'fill-current text-[#E1AD01]' : 'text-[#1B4D2E]/20'
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Quote */}
                  <div className="relative">
                    <Quote className="w-6 h-6 text-[#1B4D2E]/15 absolute -top-1 -left-1 pointer-events-none" />
                    <p className="text-xs sm:text-sm text-[#1B4D2E]/85 leading-relaxed relative z-10 italic pt-1">
                      &ldquo;{t.reviewText}&rdquo;
                    </p>
                  </div>
                </div>

                {/* Author Avatar, Name & Product Highlight */}
                <div className="mt-6 pt-4 border-t border-[#1B4D2E]/10 space-y-2">
                  <div className="flex items-center space-x-3">
                    {safeAvatar ? (
                      <img
                        src={t.avatarUrl}
                        alt={t.fullName}
                        className="w-10 h-10 rounded-full object-cover border-2 border-[#E1AD01] shrink-0 shadow-2xs"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-[#1B4D2E] text-[#E1AD01] font-extrabold text-xs flex items-center justify-center shrink-0 border-2 border-[#E1AD01]/50">
                        {getInitials(t.fullName)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="font-extrabold text-sm text-[#1B4D2E] truncate">
                        {t.fullName}
                      </div>
                      {subtitleParts.length > 0 && (
                        <div className="text-[11px] text-[#1B4D2E]/70 font-medium truncate">
                          {subtitleParts.join(' • ')}
                        </div>
                      )}
                    </div>
                  </div>

                  {t.productOrdered && (
                    <div className="text-[10px] text-[#1B4D2E]/85 font-semibold pt-1 flex items-center space-x-1">
                      <CheckCircle2 className="w-3 h-3 text-[#E1AD01] shrink-0" />
                      <span className="truncate">{t.productOrdered}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Banner with Send a Review & Quick Help Link */}
        <div className="mt-12 p-6 rounded-2xl bg-[#1B4D2E] text-[#FFF8E7] flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center space-x-3 text-center sm:text-left">
            <div className="w-10 h-10 rounded-xl bg-[#E1AD01] text-[#1B4D2E] flex items-center justify-center font-bold shrink-0">
              <Star className="w-5 h-5 fill-current" />
            </div>
            <div>
              <div className="font-bold text-sm sm:text-base text-[#FFF8E7]">
                Tried Delightful Juices at home, an event, or your store?
              </div>
              <div className="text-xs text-[#FFF8E7]/80">
                Share your honest experience with our community or ask our Quakertown kitchen a question.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 shrink-0">
            <button
              type="button"
              onClick={openReviewModal}
              className="bg-[#E1AD01] hover:bg-[#f0bc0e] text-[#1B4D2E] font-extrabold text-xs sm:text-sm px-4 py-2.5 rounded-xl transition-all shadow-xs flex items-center space-x-1.5 cursor-pointer"
            >
              <MessageSquarePlus className="w-4 h-4" />
              <span>Send a Review</span>
            </button>

            <button
              type="button"
              onClick={handleFaqNavigation}
              className="bg-white/10 hover:bg-white/20 text-[#FFF8E7] border border-white/25 font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl transition-all flex items-center space-x-1.5 cursor-pointer"
            >
              <HelpCircle className="w-4 h-4 text-[#E1AD01]" />
              <span>Ask a Question</span>
            </button>
          </div>
        </div>
      </div>

      {/* Client Review Submission Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Submit Customer Review"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200"
          onClick={() => !isSubmitting && setIsModalOpen(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-xl w-full overflow-hidden shadow-2xl border-2 border-[#E1AD01]/60 my-auto max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-[#1B4D2E] px-6 py-4 flex items-center justify-between text-[#FFF8E7] shrink-0">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl bg-[#E1AD01] text-[#1B4D2E] flex items-center justify-center">
                  <MessageSquarePlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-lg sm:text-xl text-white">
                    Share Your Experience
                  </h3>
                  <p className="text-[11px] text-[#FFF8E7]/80">
                    Your review helps others discover Delightful Juices
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsModalOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Close review form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-5">
              {submitSuccess ? (
                <div className="py-6 text-center space-y-4">
                  <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 mx-auto flex items-center justify-center">
                    <CheckCircle2 className="w-9 h-9" />
                  </div>
                  <div className="space-y-1.5">
                    <h4 className="font-display font-extrabold text-2xl text-[#1B4D2E]">
                      Review Submitted!
                    </h4>
                    <p className="text-xs sm:text-sm text-[#1B4D2E]/80 max-w-md mx-auto leading-relaxed">
                      {submitSuccess}
                    </p>
                  </div>
                  <div className="pt-2 flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSubmitSuccess(null);
                        resetForm();
                      }}
                      className="bg-[#FFF8E7] hover:bg-[#1B4D2E]/10 text-[#1B4D2E] border border-[#1B4D2E]/20 font-bold text-xs px-4 py-2.5 rounded-xl cursor-pointer"
                    >
                      Submit Another Review
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsModalOpen(false)}
                      className="bg-[#1B4D2E] hover:bg-[#143822] text-[#FFF8E7] font-bold text-xs px-5 py-2.5 rounded-xl cursor-pointer"
                    >
                      Back to Website
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitReview} className="space-y-4 text-left">
                  {formError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start space-x-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {/* Profile Picture Upload + Full Name */}
                  <div className="bg-[#FFF8E7] rounded-2xl p-4 border border-[#1B4D2E]/15 flex flex-col sm:flex-row items-center gap-4">
                    <div className="relative shrink-0">
                      {avatarDataUrl && isSafeAvatarSrc(avatarDataUrl) ? (
                        <img
                          src={avatarDataUrl}
                          alt="Profile preview"
                          className="w-18 h-18 rounded-full object-cover border-2 border-[#E1AD01] shadow-sm"
                        />
                      ) : (
                        <div className="w-18 h-18 rounded-full bg-[#1B4D2E] text-[#E1AD01] flex items-center justify-center border-2 border-[#E1AD01]/50">
                          <User className="w-8 h-8" />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 text-center sm:text-left space-y-1.5">
                      <div className="text-xs font-extrabold uppercase tracking-wider text-[#1B4D2E]">
                        Profile Picture (Optional)
                      </div>
                      <p className="text-[11px] text-[#1B4D2E]/70">
                        Upload a photo or brand logo to appear beside your review (JPEG, PNG, WebP, GIF).
                      </p>
                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          onChange={handleAvatarChange}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center space-x-1.5 bg-[#1B4D2E] hover:bg-[#143822] text-[#FFF8E7] text-xs font-bold px-3.5 py-2 rounded-xl cursor-pointer transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5 text-[#E1AD01]" />
                          <span>{avatarDataUrl ? 'Change Picture' : 'Upload Picture'}</span>
                        </button>
                        {avatarDataUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setAvatarDataUrl('');
                              setAvatarFileName('');
                            }}
                            className="inline-flex items-center space-x-1 bg-white hover:bg-red-50 text-red-700 border border-red-200 text-xs font-bold px-3 py-2 rounded-xl cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                        {avatarFileName && (
                          <span className="text-[10px] text-[#1B4D2E]/70 font-medium truncate max-w-[160px]">
                            {avatarFileName}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Full Name */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-[#1B4D2E]/80 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Sarah Johnson or Fresh Market Café"
                      className="w-full bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl px-4 py-2.5 text-sm text-[#1B4D2E] focus:ring-2 focus:ring-[#E1AD01] focus:outline-hidden"
                    />
                  </div>

                  {/* Interactive 1–5 Star Rating */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-[#1B4D2E]/80 mb-1.5">
                      Your Rating *
                    </label>
                    <div className="flex flex-wrap items-center gap-3 bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl px-4 py-2.5">
                      <div className="flex items-center space-x-1.5">
                        {[1, 2, 3, 4, 5].map((starVal) => {
                          const filled = starVal <= activeStars;
                          return (
                            <button
                              key={starVal}
                              type="button"
                              onMouseEnter={() => setHoverRating(starVal)}
                              onMouseLeave={() => setHoverRating(0)}
                              onClick={() => setRating(starVal)}
                              aria-label={`Rate ${starVal} out of 5 stars`}
                              className="p-0.5 transition-transform hover:scale-110 cursor-pointer focus:outline-hidden"
                            >
                              <Star
                                className={`w-7 h-7 transition-colors ${
                                  filled
                                    ? 'fill-[#E1AD01] text-[#E1AD01]'
                                    : 'text-[#1B4D2E]/25'
                                }`}
                              />
                            </button>
                          );
                        })}
                      </div>
                      <span className="text-xs font-bold text-[#1B4D2E]">
                        {ratingLabels[activeStars]}
                      </span>
                    </div>
                  </div>

                  {/* Review / Feedback */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold uppercase tracking-wider text-[#1B4D2E]/80">
                        Your Review / Feedback *
                      </label>
                      <span className="text-[10px] font-semibold text-[#1B4D2E]/60">
                        {reviewText.length}/1500
                      </span>
                    </div>
                    <textarea
                      required
                      rows={4}
                      maxLength={1500}
                      value={reviewText}
                      onChange={(e) => setReviewText(e.target.value)}
                      placeholder="Tell us what you ordered, how the flavors tasted, and your experience with delivery or events..."
                      className="w-full bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl px-4 py-2.5 text-sm text-[#1B4D2E] focus:ring-2 focus:ring-[#E1AD01] focus:outline-hidden resize-y"
                    />
                  </div>

                  {/* Other Relevant Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-[#1B4D2E]/80 mb-1">
                        Customer Type
                      </label>
                      <select
                        value={categoryTag}
                        onChange={(e) => setCategoryTag(e.target.value as ReviewCategoryTag)}
                        className="w-full bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[#1B4D2E] focus:ring-2 focus:ring-[#E1AD01] focus:outline-hidden"
                      >
                        {REVIEW_TAGS.map((tag) => (
                          <option key={tag} value={tag}>
                            {tag}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-[#1B4D2E]/80 mb-1">
                        Role / Occasion (Optional)
                      </label>
                      <input
                        type="text"
                        maxLength={100}
                        value={roleOrTitle}
                        onChange={(e) => setRoleOrTitle(e.target.value)}
                        placeholder="e.g. Café Owner, Wedding Host"
                        className="w-full bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-[#1B4D2E] focus:ring-2 focus:ring-[#E1AD01] focus:outline-hidden"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-[#1B4D2E]/80 mb-1">
                        City / State (Optional)
                      </label>
                      <input
                        type="text"
                        maxLength={100}
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="e.g. Quakertown, PA"
                        className="w-full bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-[#1B4D2E] focus:ring-2 focus:ring-[#E1AD01] focus:outline-hidden"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-[#1B4D2E]/80 mb-1">
                        Juice / Product Ordered
                      </label>
                      <input
                        type="text"
                        list="dj-review-products"
                        maxLength={120}
                        value={productOrdered}
                        onChange={(e) => setProductOrdered(e.target.value)}
                        placeholder="e.g. Zobo & Ginger Mango"
                        className="w-full bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-[#1B4D2E] focus:ring-2 focus:ring-[#E1AD01] focus:outline-hidden"
                      />
                      <datalist id="dj-review-products">
                        {PRODUCT_SUGGESTIONS.map((item) => (
                          <option key={item} value={item} />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  {/* Moderation Disclosure & Submit Button */}
                  <div className="pt-2 space-y-3">
                    <p className="text-[11px] text-[#1B4D2E]/65">
                      All submitted reviews are checked by our team before publishing to ensure genuine feedback.
                    </p>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full bg-[#1B4D2E] hover:bg-[#143822] disabled:opacity-60 text-[#FFF8E7] font-extrabold text-sm py-3.5 px-6 rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-[#E1AD01]" />
                          <span>Submitting Review...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-[#E1AD01]" />
                          <span>Submit Review</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
