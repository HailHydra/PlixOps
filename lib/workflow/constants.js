export const TEAMS = [
  { id: "brand", label: "Brand Team", description: "Brief Intake, Approvals & Campaign Oversight", icon: "Sparkles", tone: "amber" },
  { id: "content", label: "Content Team", description: "Script Preparation & Google Docs Submissions", icon: "FileText", tone: "indigo" },
  { id: "video", label: "Video Team", description: "Video Editing & Google Drive Deliverables", icon: "Video", tone: "blue" },
  { id: "performance", label: "Performance Team", description: "Ready-for-Live Queue, Campaign Setup & Go-Live", icon: "Rocket", tone: "green" },
  { id: "administrator", label: "Operations Admin", description: "End-to-End Pipeline & SLA Monitoring", icon: "Shield", tone: "slate" },
];

export const TEAM_VISIBLE_STATES = {
  brand: [
    "draft", "social_research", "script_approval_pending", "script_changes_requested",
    "editing_queue", "editing_in_progress", "approval_pending", "changes_requested",
    "performance_changes_requested", "approved", "ready_for_performance",
    "publishing_in_progress", "publishing_failed", "published", "on_hold", "blocked", "cancelled"
  ],
  content: [
    "social_research", "script_changes_requested", "script_approval_pending"
  ],
  video: [
    "editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested", "approval_pending", "approved"
  ],
  performance: [
    "ready_for_performance", "publishing_in_progress", "published", "publishing_failed", "performance_changes_requested"
  ],
  administrator: [
    "draft", "social_research", "script_approval_pending", "script_changes_requested",
    "editing_queue", "editing_in_progress", "approval_pending", "changes_requested",
    "approved", "ready_for_performance", "publishing_in_progress", "published",
    "publishing_failed", "performance_changes_requested", "on_hold", "blocked", "cancelled"
  ],
};

export const STAGE_CONFIG = {
  brand_intake: { label: "Brand Brief", team: "brand", order: 1 },
  content_scripting: { label: "Content Scripting", team: "content", order: 2 },
  brand_script_review: { label: "Brand Script Review", team: "brand", order: 3 },
  video_production: { label: "Video Production", team: "video", order: 4 },
  brand_video_review: { label: "Brand Video Review", team: "brand", order: 5 },
  video_approved: { label: "Approved by Brand", team: "video", order: 6 },
  perf_publishing: { label: "Performance Go-Live", team: "performance", order: 7 },
  published: { label: "Live in Market", team: "performance", order: 8 },
};

// Category routing is keyed by email so it resolves to each person's Supabase
// user id at runtime. Add per-category brand approvers to approverEmails once
// they have accounts; until then the brand review lead covers every category.
export const CATEGORY_ROUTING = {
  Skin: { writerEmail: "amit.chauhan@plixlife.com", approverEmails: [] },
  Hair: { writerEmail: "zoha.zaidi@plixlife.com", approverEmails: [] },
  Nutra: { writerEmail: "tanmay.dhodapkar@plixlife.com", approverEmails: [] },
  Joyun: { writerEmail: "himani.tyagi@plixlife.com", approverEmails: [] },
  B2G2: { writerEmail: null, approverEmails: [] },
  Global: { writerEmail: null, approverEmails: [] },
};

// Brand reviewer who also picks up briefs that have no category approver.
export const BRAND_REVIEW_LEAD_EMAIL = "vaishali.vakharia@plixlife.com";

const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

/**
 * Resolves a category's routing against the workspace user list, returning
 * Supabase user ids for the writer and approvers.
 */
export function resolveCategoryRouting(category, users = []) {
  const config = CATEGORY_ROUTING[category] || { writerEmail: null, approverEmails: [] };
  const byEmail = new Map(users.filter((u) => u?.email).map((u) => [normalizeEmail(u.email), u]));
  const writer = config.writerEmail ? byEmail.get(normalizeEmail(config.writerEmail)) : null;
  const approvers = config.approverEmails.map((email) => byEmail.get(normalizeEmail(email))).filter(Boolean);
  return {
    writerId: writer?.id || null,
    writerName: writer?.name || "Unassigned",
    approverEmails: config.approverEmails.map(normalizeEmail),
    approverIds: approvers.map((u) => u.id),
    approverNames: approvers.map((u) => u.name),
  };
}

export function isCategoryApprover(category, user) {
  const config = CATEGORY_ROUTING[category];
  return Boolean(user?.email && config?.approverEmails.some((email) => normalizeEmail(email) === normalizeEmail(user.email)));
}

export function categoryHasApprovers(category) {
  return Boolean(CATEGORY_ROUTING[category]?.approverEmails?.length);
}

/** Brand users who share the review queue: any category approver plus the review lead. */
export function isBrandReviewer(user) {
  const email = normalizeEmail(user?.email);
  if (!email || user?.role !== "brand") return false;
  if (email === normalizeEmail(BRAND_REVIEW_LEAD_EMAIL)) return true;
  return Object.values(CATEGORY_ROUTING).some((config) =>
    config.approverEmails.some((approver) => normalizeEmail(approver) === email)
  );
}

export function isBrandReviewLead(user) {
  return normalizeEmail(user?.email) === normalizeEmail(BRAND_REVIEW_LEAD_EMAIL);
}

export const CONTENT_TYPES_BY_BRIEF = {
  video: [
    "UGC",
    "Music",
    "Shorter Cut",
    "Hook Change",
    "Office Shoot",
    "Talent",
    "Pack Reduction",
    "Pack Extension",
    "Regional Music",
    "Regional VO",
    "Ending Offer Add",
    "Global English",
    "Other",
  ],
  ai: [
    "Music",
    "AI Male",
    "AI Female",
    "Priyanta",
    "Saurov",
    "Rishubh",
    "Pack Extension",
    "AI Avatar",
    "AI Hook",
    "Experimental",
    "Cyrus",
    "UGC Creator",
    "Yash",
    "Ashrafi",
    "Dr. Ojas",
  ],
  joyun: [
    "UGC",
    "Product Demo",
    "Influencer Cut",
    "Hook Change",
    "Testimonial",
    "Other",
  ],
  global: [
    "Global English",
    "Regional VO",
    "Localized Subtitles",
    "International Cut",
    "Other",
  ],
  b2g2: [
    "Offer Reel",
    "Pack Extension",
    "Combo Showcase",
    "Ending Offer Add",
    "Discount Ad",
    "Other",
  ],
};

export const DIRECT_TO_VIDEO_CONTENT_TYPES = [
  "Talent",
  "Pack Extension",
  "Pack Reduction",
];

export function shouldRouteDirectlyToVideo(contentType) {
  const normalized = String(contentType || "").trim().toLowerCase();
  return DIRECT_TO_VIDEO_CONTENT_TYPES.some((item) => item.toLowerCase() === normalized);
}

export const FALLBACK_VIDEO_EDITOR = {
  id: "usr-other-editor",
  name: "Other",
  role: "edit",
};

export const STATE_META = {
  draft: { label: "Brand Brief", tone: "neutral", team: "brand" },
  social_research: { label: "Script queue", tone: "indigo", team: "content" },
  script_changes_requested: { label: "Script changes", tone: "rose", team: "content" },
  script_approval_pending: { label: "Brand script approval", tone: "amber", team: "brand" },
  editing_queue: { label: "Video queue", tone: "indigo", team: "video" },
  editing_in_progress: { label: "Video editing", tone: "blue", team: "video" },
  approval_pending: { label: "Brand video review", tone: "amber", team: "brand" },
  changes_requested: { label: "Video rework", tone: "rose", team: "video" },
  performance_changes_requested: { label: "On Hold", tone: "rose", team: "video" },
  approved: { label: "Approved by Brand", tone: "green", team: "video" },
  ready_for_performance: { label: "Ready for live", tone: "teal", team: "performance" },
  publishing_in_progress: { label: "Publishing setup", tone: "blue", team: "performance" },
  published: { label: "Live", tone: "green", team: "performance" },
  publishing_failed: { label: "On Hold", tone: "rose", team: "performance" },
  on_hold: { label: "On hold", tone: "neutral", team: "brand" },
  blocked: { label: "Blocked", tone: "rose", team: "content" },
  cancelled: { label: "Cancelled", tone: "neutral", team: "brand" },
};

