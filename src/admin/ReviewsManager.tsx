import React, { useState, useEffect, useMemo } from 'react';
import {
  Star,
  CheckCircle2,
  XCircle,
  Clock,
  Eye,
  Trash2,
  RefreshCw,
  Search,
  Quote,
  X,
  MessageSquare,
  MapPin,
  Briefcase,
  Package,
  AlertCircle,
} from 'lucide-react';
import { CustomerReview, ReviewStatus } from '../types';
import { dataRepo } from '../lib/storage';

interface ReviewsManagerProps {
  onToast: (msg: string) => void;
  onPreviewPublic?: () => void;
}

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

function formatReviewDate(iso?: string): string {
  if (!iso) return 'Just now';
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const ReviewsManager: React.FC<ReviewsManagerProps> = ({
  onToast,
  onPreviewPublic,
}) => {
  const [reviews, setReviews] = useState<CustomerReview[]>(() => dataRepo.getAdminReviews());
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewReview, setPreviewReview] = useState<CustomerReview | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadReviews = async (showNotice = false) => {
    setIsRefreshing(true);
    setLoadError(null);
    const res = await dataRepo.refreshAdminReviews();
    setIsRefreshing(false);
    if (res.error) {
      setLoadError(res.error);
    } else if (showNotice) {
      onToast('Synced latest client reviews from database!');
    }
  };

  useEffect(() => {
    setReviews(dataRepo.getAdminReviews());
    loadReviews(false);
    const unsub = dataRepo.subscribe(() => {
      setReviews(dataRepo.getAdminReviews());
    });
    return unsub;
  }, []);

  const counts = useMemo(() => {
    return {
      all: reviews.length,
      pending: reviews.filter((r) => r.status === 'pending').length,
      approved: reviews.filter((r) => r.status === 'approved').length,
      rejected: reviews.filter((r) => r.status === 'rejected').length,
    };
  }, [reviews]);

  const filteredReviews = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reviews.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.fullName.toLowerCase().includes(q) ||
        r.reviewText.toLowerCase().includes(q) ||
        (r.location || '').toLowerCase().includes(q) ||
        (r.roleOrTitle || '').toLowerCase().includes(q) ||
        (r.productOrdered || '').toLowerCase().includes(q) ||
        r.categoryTag.toLowerCase().includes(q)
      );
    });
  }, [reviews, statusFilter, searchQuery]);

  const handleStatusChange = async (review: CustomerReview, nextStatus: ReviewStatus) => {
    setBusyId(review.id);
    const res = await dataRepo.updateReviewStatus(review.id, nextStatus);
    setBusyId(null);

    if (!res.synced) {
      onToast(`Unable to update review: ${res.error || 'Check database permissions'}`);
      return;
    }

    if (previewReview && previewReview.id === review.id) {
      setPreviewReview({ ...previewReview, status: nextStatus });
    }

    if (nextStatus === 'approved') {
      onToast(`Approved review from "${review.fullName}" — now live on website!`);
    } else if (nextStatus === 'rejected') {
      onToast(`Rejected review from "${review.fullName}" — hidden from website.`);
    } else {
      onToast(`Moved "${review.fullName}" review back to Pending.`);
    }
  };

  const handleDelete = async (review: CustomerReview) => {
    setBusyId(review.id);
    const res = await dataRepo.deleteReview(review.id);
    setBusyId(null);
    setConfirmDeleteId(null);

    if (!res.synced) {
      onToast(`Unable to delete review: ${res.error}`);
      return;
    }

    if (previewReview && previewReview.id === review.id) {
      setPreviewReview(null);
    }
    onToast(`Deleted review from "${review.fullName}".`);
  };

  const statusBadge = (status: ReviewStatus) => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center space-x-1 bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full">
          <CheckCircle2 className="w-3 h-3" />
          <span>Approved • Live</span>
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center space-x-1 bg-red-100 text-red-700 border border-red-200 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full">
          <XCircle className="w-3 h-3" />
          <span>Rejected • Hidden</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center space-x-1 bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full">
        <Clock className="w-3 h-3" />
        <span>Pending Review</span>
      </span>
    );
  };

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display font-extrabold text-2xl sm:text-3xl text-[#1B4D2E]">
            Reviews &amp; Testimonials Management
          </h2>
          <p className="text-xs sm:text-sm text-[#1B4D2E]/70">
            Preview client submissions, approve genuine reviews to appear live, or reject unwanted feedback. New submissions always start as Pending.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => loadReviews(true)}
            className="bg-white hover:bg-[#FFF8E7] text-[#1B4D2E] border border-[#1B4D2E]/20 font-bold text-xs px-4 py-2.5 rounded-xl flex items-center space-x-2 cursor-pointer shadow-2xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Refreshing...' : 'Refresh Reviews'}</span>
          </button>

          {onPreviewPublic && (
            <button
              type="button"
              onClick={onPreviewPublic}
              className="bg-[#1B4D2E] hover:bg-[#143822] text-[#FFF8E7] font-bold text-xs px-4 py-2.5 rounded-xl flex items-center space-x-2 cursor-pointer shadow-xs"
            >
              <Eye className="w-3.5 h-3.5 text-[#E1AD01]" />
              <span>View Live Section</span>
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* KPI Summary & Filter Bar */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#1B4D2E]/10 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: 'All Reviews', count: counts.all },
              { id: 'pending', label: 'Pending', count: counts.pending },
              { id: 'approved', label: 'Approved', count: counts.approved },
              { id: 'rejected', label: 'Rejected', count: counts.rejected },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-2 transition-all cursor-pointer ${
                  active
                    ? 'bg-[#1B4D2E] text-[#FFF8E7] shadow-xs'
                    : 'bg-[#FFF8E7] text-[#1B4D2E] hover:bg-[#1B4D2E]/10 border border-[#1B4D2E]/15'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                    active
                      ? 'bg-[#E1AD01] text-[#1B4D2E]'
                      : tab.id === 'pending' && tab.count > 0
                      ? 'bg-amber-200 text-amber-900'
                      : 'bg-white text-[#1B4D2E]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-[#1B4D2E]/50 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, flavor, or quote..."
            className="w-full bg-[#FFF8E7] border border-[#1B4D2E]/20 rounded-xl pl-9 pr-3 py-2 text-xs text-[#1B4D2E] focus:ring-2 focus:ring-[#E1AD01] focus:outline-hidden"
          />
        </div>
      </div>

      {/* Reviews List */}
      {filteredReviews.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-[#1B4D2E]/10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#FFF8E7] text-[#1B4D2E] flex items-center justify-center mx-auto border border-[#1B4D2E]/15">
            <MessageSquare className="w-6 h-6 text-[#E1AD01]" />
          </div>
          <h3 className="font-display font-bold text-lg text-[#1B4D2E]">
            {reviews.length === 0
              ? 'No Client Reviews Submitted Yet'
              : 'No Reviews Match Your Filter'}
          </h3>
          <p className="text-xs text-[#1B4D2E]/70 max-w-md mx-auto">
            {reviews.length === 0
              ? 'When visitors click "Send a Review" on the website, their feedback will appear here as Pending for your approval.'
              : 'Try clearing your search or switching status filters above.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filteredReviews.map((review) => {
            const safeAvatar = isSafeAvatarSrc(review.avatarUrl);
            const isBusy = busyId === review.id;
            return (
              <div
                key={review.id}
                className={`bg-white rounded-3xl p-5 sm:p-6 border shadow-xs transition-all ${
                  review.status === 'pending'
                    ? 'border-amber-300 ring-1 ring-amber-200/70'
                    : review.status === 'approved'
                    ? 'border-emerald-200'
                    : 'border-red-200/80 opacity-85'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
                  {/* Left: Client Info, Avatar, Rating & Quote */}
                  <div className="flex-1 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center space-x-3.5">
                        {safeAvatar ? (
                          <img
                            src={review.avatarUrl}
                            alt={review.fullName}
                            className="w-12 h-12 rounded-full object-cover border-2 border-[#E1AD01] shrink-0"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-[#1B4D2E] text-[#E1AD01] font-black text-sm flex items-center justify-center shrink-0 border-2 border-[#E1AD01]/40">
                            {getInitials(review.fullName)}
                          </div>
                        )}

                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display font-bold text-base sm:text-lg text-[#1B4D2E]">
                              {review.fullName}
                            </span>
                            {statusBadge(review.status)}
                            <span className="text-[10px] font-extrabold uppercase tracking-wider bg-[#FFF8E7] text-[#1B4D2E] border border-[#1B4D2E]/15 px-2 py-0.5 rounded-md">
                              {review.categoryTag}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#1B4D2E]/70 mt-1">
                            {review.roleOrTitle && (
                              <span className="inline-flex items-center space-x-1">
                                <Briefcase className="w-3 h-3 text-[#E1AD01]" />
                                <span>{review.roleOrTitle}</span>
                              </span>
                            )}
                            {review.location && (
                              <span className="inline-flex items-center space-x-1">
                                <MapPin className="w-3 h-3 text-[#E1AD01]" />
                                <span>{review.location}</span>
                              </span>
                            )}
                            {review.productOrdered && (
                              <span className="inline-flex items-center space-x-1">
                                <Package className="w-3 h-3 text-[#E1AD01]" />
                                <span>{review.productOrdered}</span>
                              </span>
                            )}
                            <span>Submitted: {formatReviewDate(review.createdAt)}</span>
                          </div>
                        </div>
                      </div>

                      <div
                        className="flex items-center space-x-1 bg-[#FFF8E7] px-3 py-1.5 rounded-xl border border-[#1B4D2E]/10"
                        aria-label={`${review.rating} out of 5 stars`}
                      >
                        {[...Array(5)].map((_, idx) => (
                          <Star
                            key={idx}
                            className={`w-4 h-4 ${
                              idx < review.rating
                                ? 'fill-[#E1AD01] text-[#E1AD01]'
                                : 'text-[#1B4D2E]/20'
                            }`}
                          />
                        ))}
                        <span className="ml-1 text-xs font-extrabold text-[#1B4D2E]">
                          {review.rating}/5
                        </span>
                      </div>
                    </div>

                    <div className="bg-[#FFF8E7]/70 rounded-2xl p-4 border border-[#1B4D2E]/10 text-xs sm:text-sm text-[#1B4D2E] leading-relaxed italic">
                      &ldquo;{review.reviewText}&rdquo;
                    </div>
                  </div>

                  {/* Right: Moderation Actions */}
                  <div className="flex flex-wrap lg:flex-col items-stretch gap-2 lg:w-44 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewReview(review)}
                      className="flex items-center justify-center space-x-1.5 bg-[#FFF8E7] hover:bg-[#1B4D2E]/10 text-[#1B4D2E] border border-[#1B4D2E]/20 font-bold text-xs py-2 px-3 rounded-xl cursor-pointer transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#E1AD01]" />
                      <span>Preview Card</span>
                    </button>

                    {review.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStatusChange(review, 'approved')}
                        className="flex items-center justify-center space-x-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs py-2 px-3 rounded-xl cursor-pointer transition-colors shadow-2xs"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                    )}

                    {review.status !== 'rejected' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStatusChange(review, 'rejected')}
                        className="flex items-center justify-center space-x-1.5 bg-red-50 hover:bg-red-600 text-red-700 hover:text-white border border-red-200 disabled:opacity-50 font-bold text-xs py-2 px-3 rounded-xl cursor-pointer transition-colors"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    )}

                    {review.status !== 'pending' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStatusChange(review, 'pending')}
                        className="flex items-center justify-center space-x-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 disabled:opacity-50 font-bold text-xs py-2 px-3 rounded-xl cursor-pointer transition-colors"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Set Pending</span>
                      </button>
                    )}

                    {confirmDeleteId === review.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDelete(review)}
                          className="flex-1 bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] py-2 px-2 rounded-xl cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-[11px] py-2 px-2 rounded-xl cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(review.id)}
                        className="flex items-center justify-center space-x-1 text-gray-500 hover:text-red-600 hover:bg-red-50 text-[11px] font-semibold py-1.5 px-3 rounded-xl cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Live Website Card Preview Modal */}
      {previewReview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Preview Review Submission"
          className="fixed inset-0 z-60 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setPreviewReview(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border-2 border-[#E1AD01]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#1B4D2E] px-6 py-4 flex items-center justify-between text-[#FFF8E7]">
              <div>
                <div className="text-[10px] font-black uppercase tracking-widest text-[#E1AD01]">
                  Live Website Card Preview
                </div>
                <h3 className="font-display font-bold text-lg text-white">
                  Review from {previewReview.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewReview(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex items-center justify-between text-xs">
                {statusBadge(previewReview.status)}
                <span className="text-[#1B4D2E]/70 font-medium">
                  Submitted {formatReviewDate(previewReview.createdAt)}
                </span>
              </div>

              {/* Exact Frontend Testimonial Card Preview */}
              <div className="bg-[#FFF8E7] rounded-3xl p-6 border border-[#1B4D2E]/15 flex flex-col justify-between shadow-sm">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#1B4D2E] bg-white border border-[#1B4D2E]/15 px-2.5 py-1 rounded-md">
                      {previewReview.categoryTag}
                    </span>
                    <div className="flex items-center space-x-0.5 text-[#E1AD01]">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-3.5 h-3.5 ${
                            i < previewReview.rating
                              ? 'fill-current text-[#E1AD01]'
                              : 'text-[#1B4D2E]/20'
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <Quote className="w-6 h-6 text-[#1B4D2E]/15 absolute -top-1 -left-1 pointer-events-none" />
                    <p className="text-sm text-[#1B4D2E]/85 leading-relaxed relative z-10 italic pt-1">
                      &ldquo;{previewReview.reviewText}&rdquo;
                    </p>
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t border-[#1B4D2E]/10 space-y-2">
                  <div className="flex items-center space-x-3">
                    {isSafeAvatarSrc(previewReview.avatarUrl) ? (
                      <img
                        src={previewReview.avatarUrl}
                        alt={previewReview.fullName}
                        className="w-10 h-10 rounded-full object-cover border-2 border-[#E1AD01] shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-[#1B4D2E] text-[#E1AD01] font-extrabold text-xs flex items-center justify-center shrink-0">
                        {getInitials(previewReview.fullName)}
                      </div>
                    )}
                    <div>
                      <div className="font-extrabold text-sm text-[#1B4D2E]">
                        {previewReview.fullName}
                      </div>
                      {(previewReview.roleOrTitle || previewReview.location) && (
                        <div className="text-[11px] text-[#1B4D2E]/70 font-medium">
                          {[previewReview.roleOrTitle, previewReview.location]
                            .filter(Boolean)
                            .join(' • ')}
                        </div>
                      )}
                    </div>
                  </div>
                  {previewReview.productOrdered && (
                    <div className="text-[10px] text-[#1B4D2E]/85 font-semibold pt-1 flex items-center space-x-1">
                      <CheckCircle2 className="w-3 h-3 text-[#E1AD01] shrink-0" />
                      <span>{previewReview.productOrdered}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Preview Modal Decision Buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  disabled={busyId === previewReview.id || previewReview.status === 'rejected'}
                  onClick={() => handleStatusChange(previewReview, 'rejected')}
                  className="bg-red-50 hover:bg-red-600 text-red-700 hover:text-white border border-red-200 disabled:opacity-45 font-bold text-xs px-4 py-2.5 rounded-xl flex items-center space-x-1.5 cursor-pointer transition-colors"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Reject</span>
                </button>

                <button
                  type="button"
                  disabled={busyId === previewReview.id || previewReview.status === 'approved'}
                  onClick={() => handleStatusChange(previewReview, 'approved')}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white font-bold text-xs px-5 py-2.5 rounded-xl flex items-center space-x-1.5 cursor-pointer transition-colors shadow-sm"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Accept &amp; Publish Live</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
