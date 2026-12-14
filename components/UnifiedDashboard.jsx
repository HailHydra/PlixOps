"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Bell, Calendar as CalendarIcon, Check, CheckCheck, ChevronDown, ChevronLeft, CircleHelp, ExternalLink, FileText, Film,
  Folder, FolderOpen, LayoutDashboard, List, LogOut, Menu, MessageSquareWarning,
  PlayCircle, Plus, Rocket, Search, Send, Smartphone, Sparkles, UploadCloud, User, Video, X
} from "lucide-react";
import PersonalSpace from "@/components/PersonalSpace";
import FinalVideoForm from "@/components/FinalVideoForm";
import {
  CONTENT_TYPES_BY_BRIEF,
  FALLBACK_VIDEO_EDITOR,
  TEAM_VISIBLE_STATES,
  categoryHasApprovers,
  isBrandReviewLead,
  isBrandReviewer,
  isCategoryApprover,
  resolveCategoryRouting,
  shouldRouteDirectlyToVideo,
} from "@/lib/workflow/constants";
import { MAX_REVIEW_VIDEO_MB } from "@/lib/video/constants";
import plixProductsCatalog from "@/data/plix-products.json";
import { computePipelineMetrics, transitionTask } from "@/lib/workflow/engine";
import {
  NotificationService,
  INITIAL_NOTIFICATIONS,
  NOTIFICATION_EVENTS,
  PRIMARY_NOTIFICATION_PHONE,
} from "@/lib/notifications/notification-service";

const STATE = {
  draft: { label: "Brand Brief", tone: "teal" },
  social_research: { label: "Script queue", tone: "teal" },
  script_changes_requested: { label: "Script changes", tone: "rose" },
  script_approval_pending: { label: "Brand script approval", tone: "amber" },
  editing_queue: { label: "Video queue", tone: "teal" },
  editing_in_progress: { label: "Working", tone: "blue" },
  changes_requested: { label: "Video changes", tone: "rose" },
  performance_changes_requested: { label: "On Hold", tone: "rose" },
  approval_pending: { label: "Brand video review", tone: "amber" },
  approved: { label: "Approved by Brand", tone: "green" },
  ready_for_performance: { label: "Ready for live", tone: "teal" },
  publishing_in_progress: { label: "Setup in progress", tone: "blue" },
  published: { label: "Live", tone: "green" },
  publishing_failed: { label: "On Hold", tone: "rose" },
  on_hold: { label: "On hold", tone: "gray" },
  blocked: { label: "Blocked", tone: "rose" },
  cancelled: { label: "Cancelled", tone: "gray" },
};

// Isolated Kanban Columns - Each team dashboard ONLY exposes their permitted stages
const ROLE_COLUMNS = {
  brand: [
    ["draft", "Brand Brief"],
    ["script_approval_pending", "Script Approval"],
    ["approval_pending", "Video Review"],
    ["approved", "Approved Videos"],
  ],
  content: [
    ["social_research", "Script queue"],
    ["script_changes_requested", "Script changes"],
    ["script_approval_pending", "Brand approval"],
  ],
  edit: [
    ["editing_queue", "Video queue"],
    ["editing_in_progress", "Working"],
    ["changes_requested", "Video changes"],
    ["approval_pending", "Video approval"],
  ],
  video: [
    ["editing_queue", "Video queue"],
    ["editing_in_progress", "Working"],
    ["changes_requested", "Video changes"],
    ["approval_pending", "Video approval"],
  ],
  video_manager: [
    ["editing_queue", "Video queue"],
    ["editing_in_progress", "Working"],
    ["changes_requested", "Video changes"],
    ["approval_pending", "Video approval"],
  ],
  performance: [
    ["ready_for_performance", "Ready for live"],
    ["published", "Live"],
    ["publishing_failed", "On Hold"],
  ],
  administrator: [
    ["draft", "Brand Brief"],
    ["social_research", "Content scripting"],
    ["editing_queue", "Video editing"],
    ["ready_for_performance", "Ready for live"],
    ["published", "Live in market"],
  ],
};

function normalizeRole(role) {
  if (role === "edit") return "video";
  return role || "content";
}

function roleLabel(role) {
  switch (role) {
    case "brand": return "Brand Team";
    case "content": return "Content Team";
    case "edit":
    case "video": return "Video Team";
    case "performance": return "Performance Team";
    case "administrator": return "Operations Admin";
    default: return role;
  }
}

function briefType(task) {
  return task.briefType || (task.sourceSheet === "AI Tracker Main" || task.campaign === "AI Tracker Main" ? "ai" : "video");
}

function sourceSheet(task) {
  return task.sourceSheet || task.source?.sheet || (briefType(task) === "ai" ? "AI Tracker Main" : "Work Plan");
}

function taskRecentTimestamp(task) {
  const candidates = [
    task.updatedAt,
    task.brandBriefCreatedAt,
    task.finalVideoSubmittedAt,
    ...(task.activity || []).map((item) => item.at),
    ...(task.approvals || []).flatMap((item) => [item.requestedAt, item.decidedAt]),
    ...(task.versions || []).flatMap((item) => [item.submittedAt, item.decidedAt]),
    ...(task.contentChangeRequests || []).map((item) => item.requestedAt),
    ...(task.performanceChangeRequests || []).map((item) => item.requestedAt),
  ];
  return Math.max(0, ...candidates.map((value) => new Date(value || 0).getTime()).filter(Number.isFinite));
}

function dedupeUsers(users) {
  return [...new Map((users || []).map((user) => [user.id, user])).values()];
}

function formatDateTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function Avatar({ person, small = false }) {
  return <span className={`avatar ${person?.tone || "slate"} ${small ? "small" : ""}`}>{person?.initials || "TM"}</span>;
}

function Priority({ value }) {
  const code = (value || "P2").toUpperCase();
  return <span className={`priority priority-${code.toLowerCase()}`}>{code}</span>;
}

function BriefBadge({ task }) {
  const b = briefType(task);
  const labels = {
    video: "Video",
    ai: "AI",
    joyun: "Joyun",
    global: "Global",
    b2g2: "B2G2",
  };
  const label = labels[b] || String(b).toUpperCase();
  return <span className={`brief-badge ${b}`}>{label}</span>;
}

function ContentTypeBadge({ value }) {
  return <span className="content-type-badge">{value || "Content type not set"}</span>;
}

function TaskHeaderBadges({ task }) {
  return <div className="task-header-badges"><Priority value={task.priority} /><BriefBadge task={task} /><ContentTypeBadge value={task.contentType} /></div>;
}

function Status({ state }) {
  const meta = STATE[state] || { label: state, tone: "gray" };
  return <span className={`status ${meta.tone}`}><i />{meta.label}</span>;
}

function GoogleDriveIntegration() {
  const [integration, setIntegration] = useState({ status: "not_connected", loading: true });

  const loadStatus = async () => {
    try {
      const response = await fetch("/api/integrations/google-drive/status?verify=true", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load Google Drive status.");
      setIntegration({ ...data, loading: false });
    } catch (error) {
      setIntegration({
        status: "authorization_failed",
        loading: false,
        lastError: { message: error.message || "Could not load Google Drive status." },
      });
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const statusKey = integration.loading ? "connecting" : integration.status;
  const statusMeta = {
    not_connected: { label: "Not Connected", tone: "gray" },
    connecting: { label: "Connecting", tone: "amber" },
    connected: { label: "Connected", tone: "green" },
    authorization_failed: { label: "Authorization Failed", tone: "rose" },
  }[statusKey] || { label: "Not Connected", tone: "gray" };

  const connect = () => {
    setIntegration((current) => ({ ...current, status: "connecting", loading: false, lastError: null }));
    window.location.assign("/api/integrations/google-drive/authorize");
  };

  return (
    <section className="drive-integration-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">ADMIN INTEGRATIONS</span>
          <h1>Google Drive Archive</h1>
          <p>Secure OAuth connection for automatic video-iteration logging.</p>
        </div>
      </div>

      <article className="drive-integration-card panel">
        <div className="drive-integration-icon"><UploadCloud size={24} /></div>
        <div className="drive-integration-copy">
          <div className="drive-integration-heading">
            <div>
              <h2>Google Drive</h2>
              <p>New and revised Video Team files are archived after submission.</p>
            </div>
            <span className={`status ${statusMeta.tone}`}><i />{statusMeta.label}</span>
          </div>

          {integration.lastError && (
            <div className="drive-integration-error">
              <strong>{integration.lastError.code || "GOOGLE_AUTHORIZATION_FAILED"}</strong>
              <span>{integration.lastError.message}</span>
            </div>
          )}

          <dl className="drive-integration-details">
            <div><dt>OAuth client</dt><dd>{integration.clientConfigured ? "Configured" : "Missing"}</dd></div>
            <div><dt>Refresh token</dt><dd>{integration.tokenStored ? "Stored securely" : "Not stored"}</dd></div>
            <div>
              <dt>Archive folder</dt>
              <dd>
                {integration.destination?.webViewLink ? (
                  <a href={integration.destination.webViewLink} target="_blank" rel="noreferrer">{integration.destination.name || "Open folder"} <ExternalLink size={12} /></a>
                ) : integration.destination?.id || "Not configured"}
              </dd>
            </div>
            <div><dt>Write access</dt><dd>{integration.destination?.verified ? "Verified" : integration.connected ? "Not verified" : "Connect first"}</dd></div>
          </dl>

          <div className="drive-integration-actions">
            <button className="button primary" onClick={connect} disabled={statusKey === "connecting"}>
              <UploadCloud size={15} />
              {integration.connected ? "Reconnect Google Drive" : statusKey === "connecting" ? "Connecting..." : "Connect Google Drive"}
            </button>
            <button className="button" onClick={loadStatus} disabled={integration.loading}>Refresh status</button>
          </div>
        </div>
      </article>
    </section>
  );
}

function OwnerSelect({ task, writers, onChange, compact = false }) {
  return (
    <select
      className={`owner-select ${compact ? "compact" : ""}`}
      value={task.scriptOwnerId || task.contentOwnerId || ""}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(task.id, event.target.value)}
      aria-label={`Assign writer for ${task.title}`}
    >
      <option value="">Unassigned</option>
      {writers.map((writer) => <option value={writer.id} key={writer.id}>{writer.name}</option>)}
    </select>
  );
}

function EditorSelect({ task, editors, onChange, compact = false }) {
  return (
    <select
      className={`owner-select ${compact ? "compact" : ""}`}
      value={task.editorId || ""}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(task.id, event.target.value)}
      aria-label={`Assign editor for ${task.title}`}
    >
      <option value="">Unassigned dispatch</option>
      {editors.map((editor) => <option value={editor.id} key={editor.id}>{editor.name}</option>)}
    </select>
  );
}

function latestBrandVideoChangeRequest(task) {
  return (task.approvals || []).find((approval) =>
    approval.type === "video" &&
    approval.status === "changes_requested" &&
    approval.decisionComment
  );
}

function isBrandBriefRecord(task) {
  return task.origin === "brand_brief" || Boolean(
    !task.sourceTaskId && task.creatorId && task.brandOwnerId
  );
}

function referenceDisplayName(reference) {
  try {
    const url = new URL(reference);
    const host = url.hostname.replace(/^www\./, "");
    if (host.includes("instagram.com")) return "Open Instagram reference";
    if (host.includes("facebook.com") || host.includes("meta.com")) return "Open Meta reference";
    return `Open ${host} reference`;
  } catch {
    return reference;
  }
}

function extractReferenceUrl(reference) {
  return String(reference || "").match(/https?:\/\/[^\s|]+/i)?.[0] || null;
}

function CardReferences({ references = [] }) {
  if (!references.length) return <span>No references attached</span>;
  return (
    <div className="card-reference-links">
      {references.map((reference, index) => {
        const href = extractReferenceUrl(reference);
        return href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            key={`${reference}-${index}`}
            onClick={(event) => event.stopPropagation()}
          >
            <ExternalLink size={11} />{referenceDisplayName(href)}
          </a>
        ) : (
          <span key={`${reference}-${index}`}>{reference}</span>
        );
      })}
    </div>
  );
}

function buildTeamCommentHistory(task) {
  const comments = [];
  const add = ({ id, team, actor, label, iteration, comment, at }) => {
    const text = String(comment || "").trim();
    if (!text) return;
    comments.push({ id, team, actor, label, iteration, comment: text, at });
  };
  const createdAt = task.brandBriefCreatedAt ||
    (task.stageDurations || []).find((stage) => stage.stage === "brand_intake")?.startedAt ||
    (task.activity || []).at(-1)?.at;

  add({
    id: "brand-brief-comment",
    team: "Brand Team",
    actor: "Brand Team",
    label: "Original brief",
    iteration: 1,
    comment: task.summary,
    at: createdAt,
  });

  const sourceComments = [
    ["source-content", "Content Team", "Source campaign comment", task.sourceInputs?.contentComments],
    ["source-video", "Video Team", "Source campaign comment", task.sourceInputs?.videoComments],
    ["source-performance", "Performance Team", "Source campaign request", task.sourceInputs?.performanceComments],
  ];
  sourceComments.forEach(([id, team, label, comment]) => add({ id, team, label, comment }));
  if (task.additionalComments !== task.sourceInputs?.performanceComments) {
    add({
      id: "performance-additional-comment",
      team: "Performance Team",
      actor: task.sourceInputs?.requestedBy,
      label: "Additional-content request",
      iteration: 1,
      comment: task.additionalComments,
      at: task.sourceInputs?.requestedAt,
    });
  }

  const approvalComments = new Set();
  const decisionComments = new Set();
  const approvalIterations = { script: 0, video: 0 };
  [...(task.approvals || [])]
    .sort((left, right) => new Date(left.requestedAt || 0) - new Date(right.requestedAt || 0))
    .forEach((approval) => {
      const type = approval.type === "video" ? "video" : "script";
      approvalIterations[type] += 1;
      const iteration = approvalIterations[type];
      const submittingTeam = type === "video" ? "Video Team" : "Content Team";
      const assetLabel = type === "video" ? "Video" : "Script";
      add({
        id: `${approval.id || `${type}-${iteration}`}-submission`,
        team: submittingTeam,
        actor: approval.requestedBy,
        label: `${assetLabel} submitted for approval`,
        iteration,
        comment: approval.comment,
        at: approval.requestedAt,
      });
      if (approval.comment) approvalComments.add(`${type}:${String(approval.comment).trim()}`);
      add({
        id: `${approval.id || `${type}-${iteration}`}-decision`,
        team: "Brand Team",
        actor: approval.decidedBy,
        label: approval.status === "changes_requested"
          ? `${assetLabel} changes requested`
          : `${assetLabel} approval decision`,
        iteration,
        comment: approval.decisionComment,
        at: approval.decidedAt,
      });
      if (approval.decisionComment) decisionComments.add(`${type}:${String(approval.decisionComment).trim()}`);
    });

  [...(task.versions || [])]
    .sort((left, right) => (Number(left.number) || 0) - (Number(right.number) || 0))
    .forEach((version) => {
      if (!approvalComments.has(`video:${String(version.comment || "").trim()}`)) {
        add({
          id: `${version.id}-comment`,
          team: "Video Team",
          actor: version.submittedBy,
          label: "Video submitted for approval",
          iteration: version.number,
          comment: version.comment,
          at: version.submittedAt,
        });
      }
      if (!decisionComments.has(`video:${String(version.brandDecisionComment || "").trim()}`)) {
        add({
          id: `${version.id}-brand-decision`,
          team: "Brand Team",
          actor: version.decidedBy,
          label: version.status === "Changes requested" ? "Video changes requested" : "Video approval decision",
          iteration: version.number,
          comment: version.brandDecisionComment,
          at: version.decidedAt,
        });
      }
    });

  [...(task.contentChangeRequests || [])]
    .sort((left, right) => new Date(left.requestedAt || 0) - new Date(right.requestedAt || 0))
    .forEach((request, index) => add({
      id: request.id || `content-change-${index}`,
      team: "Video Team",
      actor: request.requestedBy,
      label: "Content changes requested",
      iteration: index + 1,
      comment: request.comment,
      at: request.requestedAt,
    }));

  [...(task.performanceChangeRequests || [])]
    .sort((left, right) => new Date(left.requestedAt || 0) - new Date(right.requestedAt || 0))
    .forEach((request, index) => add({
      id: request.id || `performance-change-${index}`,
      team: "Performance Team",
      actor: request.requestedBy,
      label: "Video redo requested",
      iteration: index + 1,
      comment: request.comment,
      at: request.requestedAt,
    }));

  return comments.sort((left, right) => new Date(right.at || 0) - new Date(left.at || 0));
}

function TeamCommentHistory({ task, showDates = false }) {
  const comments = buildTeamCommentHistory(task);
  return (
    <section className="detail-section">
      <div className="section-title">
        <h3>All Team Comments</h3>
        <span className="eyebrow">{comments.length} across all iterations</span>
      </div>
      {comments.length ? (
        <div className="team-comment-history">
          {comments.map((entry) => (
            <article className="team-comment-entry" key={entry.id}>
              <header>
                <span className={`team-comment-team ${entry.team.toLowerCase().split(" ")[0]}`}>{entry.team}</span>
                <span>{entry.label}{entry.iteration ? ` · Iteration ${entry.iteration}` : ""}</span>
              </header>
              <p>{entry.comment}</p>
              {(entry.actor || (showDates && entry.at)) && (
                <footer>
                  {entry.actor || entry.team}{showDates && entry.at ? ` · ${formatDateTime(entry.at)}` : ""}
                </footer>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="muted">No comments have been added yet.</p>
      )}
    </section>
  );
}

function TaskCard({
  task,
  role,
  currentUserId = null,
  writers = [],
  editors = [],
  users = [],
  canAssignEditor = false,
  onOpen,
  onAssign,
  onAssignEditor,
}) {
  const isPerformanceCard = role === "performance";
  const isVideoTask = ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested", "approval_pending", "approved"].includes(task.state);
  const owner = (users || []).find((person) => person.id === (isVideoTask ? task.editorId : (task.scriptOwnerId || task.contentOwnerId)));
  const brandVideoFeedback = latestBrandVideoChangeRequest(task);
  const assignedNudge =
    currentUserId && role === "content" &&
    task.writerAssignmentNudge?.targetUserId === currentUserId &&
    (task.scriptOwnerId === currentUserId || task.contentOwnerId === currentUserId)
      ? task.writerAssignmentNudge
      : currentUserId && ["edit", "video"].includes(role) &&
        task.editorAssignmentNudge?.targetUserId === currentUserId &&
        task.editorId === currentUserId
        ? task.editorAssignmentNudge
        : null;

  return (
    <article
      className={`task-card ${assignedNudge ? "task-card-assigned-highlight" : ""}`}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(task)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && ["Enter", " "].includes(event.key)) {
          event.preventDefault();
          onOpen(task);
        }
      }}
    >
      {assignedNudge && (
        <div className="card-assigned-banner">
          <span>Task Assigned</span>
          {assignedNudge.assignedBy && <small>by {assignedNudge.assignedBy}</small>}
        </div>
      )}
      <div className="task-card-top">
        <TaskHeaderBadges task={task} />
        <Status state={task.state} />
      </div>
      <h3>{task.title}</h3>
      <p>{task.product} <i /> {task.category} <i /> Hook: <strong>{task.hookName || "Not set"}</strong></p>
      <div className="requirement-preview reference-preview">
        <b>References</b>
        <CardReferences references={task.references || []} />
      </div>
      {!isPerformanceCard && (
        <>
          <div className="requirement-preview">
            <b>Brand Comments</b>
            <span>{task.summary || "No comments provided."}</span>
          </div>
          {task.additionalComments && (
            <div className="requirement-preview">
              <b>Performance Additional Comments</b>
              <span>{task.additionalComments}</span>
            </div>
          )}
          {brandVideoFeedback && task.state === "changes_requested" && (
            <div className="requirement-preview" style={{ background: "#fff1f2", borderColor: "#fecdd3" }}>
              <b style={{ color: "#9f1239" }}>Brand Change Request</b>
              <span style={{ color: "#9f1239" }}>{brandVideoFeedback.decisionComment}</span>
            </div>
          )}
        </>
      )}
      {(isPerformanceCard
        ? (task.finalVideoUrl || task.videoLink || task.sourceInputs?.videoUrl)
        : (task.scriptLink || task.videoLink || task.finalVideoUrl || task.sourceInputs?.videoUrl || task.sourceInputs?.scriptUrl)) && (
        <div className="requirement-preview team-input-preview">
          <b>{isPerformanceCard ? "Video Deliverable" : "Team Input"}</b>
          <span>
            {isPerformanceCard
              ? (task.finalVideoUrl
                ? "Masterlink & approved video ready"
                : "Approved video attached")
              : (task.sourceInputs?.videoUrl || task.sourceInputs?.scriptUrl
                ? "Source video and script attached"
                : task.finalVideoUrl
                ? "Final video attached"
                : task.videoLink
                  ? "Video cut attached"
                  : "Script attached")}
          </span>
        </div>
      )}
      <div className="card-assignment">
        <span>
          <b>{isVideoTask ? "Assigned editor" : "Assigned owner"}</b>
          <span className="owner"><Avatar person={owner} small />{owner?.name || "Unassigned"}</span>
        </span>
        {isVideoTask
          ? (canAssignEditor && onAssignEditor ? <EditorSelect task={task} editors={editors} onChange={onAssignEditor} compact /> : null)
          : role === "content" ? <OwnerSelect task={task} writers={writers} onChange={onAssign} compact /> : null}
      </div>
    </article>
  );
}

function Board({ tasks, role, currentUserId = null, columns, writers, editors = [], users, canAssignEditor = false, onOpen, onAssign, onAssignEditor }) {
  const [columnSearches, setColumnSearches] = useState({});
  const [mobileOpenColumn, setMobileOpenColumn] = useState(columns[0]?.[0] || null);

  return (
    <div className={`kanban mobile-stage-board ${columns.length >= 4 ? "four-column-kanban" : ""}`}>
      {columns.map(([colKey, label]) => {
        const columnQuery = (columnSearches[colKey] || "").trim().toLowerCase();
        const columnItems = tasks.filter((task) => {
          if (colKey === "needs_assignment") {
            return task.state === "editing_queue" && !task.editorId;
          }
          if (colKey === "assigned_queue") {
            return task.state === "editing_queue" && Boolean(task.editorId);
          }
          if (colKey === "editing_queue") {
            return task.state === "editing_queue" && !task.editorId;
          }
          if (colKey === "editing_in_progress") {
            return task.state === "editing_in_progress" || (task.state === "editing_queue" && Boolean(task.editorId));
          }
          if (colKey === "changes_requested") {
            return task.state === "changes_requested" || task.state === "performance_changes_requested";
          }
          if (colKey === "approval_pending") {
            return task.state === "approval_pending" || task.state === "approved";
          }
          if (colKey === "publishing_failed") {
            return task.state === "publishing_failed" || task.state === "performance_changes_requested";
          }
          return task.state === colKey;
        });
        const items = columnQuery
          ? columnItems.filter((task) => {
              const searchableText = [
                task.id,
                task.title,
                task.hookName,
                task.product,
                task.category,
                task.contentType,
                task.summary,
                ...(task.references || []),
              ].filter(Boolean).join(" ").toLowerCase();
              return searchableText.includes(columnQuery);
            })
          : columnItems;

        const stateTone = STATE[colKey]?.tone || (colKey === "needs_assignment" ? "amber" : colKey === "assigned_queue" ? "blue" : "teal");

        return (
          <section className={`kanban-column ${mobileOpenColumn === colKey ? "mobile-open" : ""}`} key={colKey}>
            <header>
              <span className={`column-dot ${stateTone}`} />
              <strong>{label}</strong>
              <b>{items.length}</b>
              <button
                type="button"
                className="mobile-stage-toggle"
                aria-expanded={mobileOpenColumn === colKey}
                aria-controls={`board-stage-${colKey}`}
                onClick={() => setMobileOpenColumn((current) => current === colKey ? null : colKey)}
              >
                <span className={`column-dot ${stateTone}`} />
                <strong>{label}</strong>
                <b>{items.length}</b>
                <ChevronDown size={18} />
              </button>
            </header>
            <label className="column-search section-search">
              <Search size={15} />
              <input
                type="search"
                value={columnSearches[colKey] || ""}
                onChange={(event) => {
                  const value = event.target.value;
                  setColumnSearches((current) => ({ ...current, [colKey]: value }));
                }}
                placeholder={`Search ${label.toLowerCase()}`}
                aria-label={`Search ${label} cards`}
              />
            </label>
            <div className="column-cards" id={`board-stage-${colKey}`}>
              {items.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  role={role}
                  currentUserId={currentUserId}
                  writers={writers}
                  editors={editors}
                  users={users}
                  canAssignEditor={canAssignEditor}
                  onOpen={onOpen}
                  onAssign={onAssign}
                  onAssignEditor={onAssignEditor}
                />
              ))}
              {!items.length && (
                <div className="column-empty">
                  {columnQuery ? <Search size={19} /> : <Check size={19} />}
                  <span>{columnQuery ? "No matching tasks" : "No tasks in this queue"}</span>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function isResubmittedRevision(task) {
  if (!["script_approval_pending", "approval_pending"].includes(task.state)) return false;

  const relevantChangeStates = task.state === "script_approval_pending"
    ? ["script_changes_requested"]
    : ["changes_requested", "performance_changes_requested"];
  const relevantApprovalType = task.state === "script_approval_pending" ? "script" : "video";
  const hasRevisionActivity = (task.activity || []).some((item) =>
    relevantChangeStates.includes(item.state)
  );
  const hasRevisionApproval = (task.approvals || []).some((approval) =>
    approval.type === relevantApprovalType && approval.status === "changes_requested"
  );

  return hasRevisionActivity || hasRevisionApproval || (
    task.state === "script_approval_pending" && Boolean(task.contentChangeRequests?.length)
  );
}

function revisionSection(task) {
  if (["script_changes_requested", "script_approval_pending"].includes(task.state)) {
    return "script_changes_requested";
  }

  if (["changes_requested", "performance_changes_requested", "approval_pending"].includes(task.state)) {
    return "changes_requested";
  }

  return null;
}

function matchesBrandFolder(task, folder) {
  const isRevisionResubmission = isResubmittedRevision(task);

  if (folder.id === "brief_drafts") {
    return task.state === "draft" || isBrandBriefRecord(task);
  }

  if (folder.id === "revisions_feedback") {
    return folder.states.includes(task.state) || isRevisionResubmission;
  }

  if (["script_approval", "video_approval"].includes(folder.id) && isRevisionResubmission) {
    return false;
  }

  return folder.states.includes(task.state);
}

function BrandFolderView({ tasks, onOpen, onCreateBrief, writers = [], users = [], onAssign }) {
  const [activeFolderId, setActiveFolderId] = useState(null);
  const [folderView, setFolderView] = useState("board"); // Board view by default
  const [folderSearch, setFolderSearch] = useState("");
  const [sectionSearches, setSectionSearches] = useState({});
  const [mobileOpenColumn, setMobileOpenColumn] = useState(null);
  const [groupBy, setGroupBy] = useState("category"); // "category" | "priority" | "state"

  const folders = useMemo(() => [
    {
      id: "brief_drafts",
      name: "Brand Brief",
      states: ["draft"],
      color: "#0f8975",
    },
    {
      id: "script_approval",
      name: "Script Approval",
      states: ["script_approval_pending"],
      color: "#d97706",
    },
    {
      id: "video_approval",
      name: "Video Review",
      states: ["approval_pending"],
      color: "#4f46e5",
    },
    {
      id: "revisions_feedback",
      name: "Revisions",
      states: ["script_changes_requested", "changes_requested"],
      color: "#dc2626",
    },
    {
      id: "live_campaigns",
      name: "Approved Videos",
      states: ["approved", "ready_for_performance", "publishing_in_progress", "published"],
      color: "#16a34a",
    },
  ], []);

  const activeFolder = folders.find((f) => f.id === activeFolderId);
  const rawFolderTasks = useMemo(() => {
    if (!activeFolder) return [];
    return tasks.filter((task) => matchesBrandFolder(task, activeFolder));
  }, [tasks, activeFolder]);

  const folderTasks = useMemo(() => {
    if (!folderSearch) return rawFolderTasks;
    const query = folderSearch.toLowerCase();
    return rawFolderTasks.filter((t) => {
      const text = [t.id, t.title, t.hookName, t.product, t.category, t.contentType].join(" ").toLowerCase();
      return text.includes(query);
    });
  }, [rawFolderTasks, folderSearch]);

  // When a folder is clicked, render the folder view (Board view by default)
  if (activeFolder) {
    const isMultiState = activeFolder.states.length > 1;

    let boardColumns = [];
    if (activeFolder.id === "revisions_feedback") {
      boardColumns = [
        ["script_changes_requested", "Script Changes", "rose"],
        ["changes_requested", "Video Changes", "rose"],
      ];
    } else if (groupBy === "category") {
      boardColumns = [
        ["Skin", "Skin (Amit / Sanjeet)", "teal"],
        ["Hair", "Hair (Zoha / Sidhharth)", "blue"],
        ["Nutra", "Nutra (Tanmay / Sindhura)", "amber"],
        ["Joyun", "Joyun (Himani / Shama)", "rose"],
        ["B2G2", "B2G2", "green"],
        ["Global", "Global", "neutral"],
      ];
    } else if (groupBy === "priority") {
      boardColumns = [
        ["P0", "P0", "rose"],
        ["P1", "P1", "amber"],
        ["P2", "P2", "teal"],
        ["R0", "R0", "blue"],
      ];
    } else {
      boardColumns = activeFolder.states.map((s) => [
        s,
        STATE[s]?.label || s,
        STATE[s]?.tone || "teal",
      ]);
    }

    return (
      <div className="folder-detail-container">
        <div className="folder-detail-header">
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <button className="button folder-back-btn" onClick={() => setActiveFolderId(null)}>
              <ArrowLeft size={15} />
              <span>Back</span>
            </button>
            <div className="folder-breadcrumb">
              <span onClick={() => setActiveFolderId(null)} className="crumb-link">
                Folders
              </span>
              <span className="crumb-separator">/</span>
              <span className="crumb-active">
                <Folder size={16} style={{ color: activeFolder.color }} />
                <strong>{activeFolder.name}</strong>
                <b className="folder-badge">{folderTasks.length}</b>
              </span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginLeft: "auto" }}>
            <label className="column-search" style={{ height: "36px", marginBottom: 0, minWidth: "190px" }}>
              <Search size={14} />
              <input
                type="text"
                value={folderSearch}
                onChange={(e) => setFolderSearch(e.target.value)}
                placeholder={`Search ${activeFolder.name}...`}
                style={{ border: 0, outline: 0, background: "transparent", fontSize: "12px", width: "100%" }}
              />
            </label>

            {activeFolder.id !== "revisions_feedback" && (
              <select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value)}
                className="owner-select compact"
                style={{ minHeight: "36px", fontSize: "11px", fontWeight: "700" }}
                aria-label="Group briefs by"
              >
                <option value="category">Board: By Category</option>
                <option value="priority">Board: By Priority</option>
                {isMultiState && <option value="state">Board: By Sub-Stage</option>}
              </select>
            )}

            <div className="view-toggle" style={{ margin: 0 }}>
              <button
                className={folderView === "board" ? "active" : ""}
                onClick={() => setFolderView("board")}
                title="Kanban Board View"
              >
                <LayoutDashboard size={15} />
                Board
              </button>
              <button
                className={folderView === "list" ? "active" : ""}
                onClick={() => setFolderView("list")}
                title="Table List View"
              >
                <List size={15} />
                List
              </button>
            </div>

            {activeFolder.id === "brief_drafts" && onCreateBrief && (
              <button
                className="button primary"
                style={{ minHeight: "36px", padding: "0 13px", fontSize: "12px" }}
                onClick={onCreateBrief}
              >
                <Plus size={14} />New brief
              </button>
            )}
          </div>
        </div>

        {folderView === "board" ? (
          <div className="kanban folder-kanban mobile-stage-board">
            {boardColumns.map(([colKey, colLabel, tone]) => {
              const sectionSearchKey = `${activeFolder.id}:${groupBy}:${colKey}`;
              const sectionSearch = sectionSearches[sectionSearchKey] || "";
              const sectionQuery = sectionSearch.trim().toLowerCase();
              const unfilteredColItems = folderTasks.filter((task) => {
                if (activeFolder.id === "revisions_feedback") return revisionSection(task) === colKey;
                if (groupBy === "category") return (task.category || "B2G2") === colKey;
                if (groupBy === "priority") return task.priority === colKey;
                return task.state === colKey;
              });
              const colItems = sectionQuery
                ? unfilteredColItems.filter((task) => {
                    const searchableText = [
                      task.id,
                      task.title,
                      task.hookName,
                      task.product,
                      task.category,
                      task.contentType,
                      task.summary,
                      task.priority,
                    ].filter(Boolean).join(" ").toLowerCase();
                    return searchableText.includes(sectionQuery);
                  })
                : unfilteredColItems;

              return (
                <section className={`kanban-column ${mobileOpenColumn === colKey || (mobileOpenColumn === null && boardColumns[0]?.[0] === colKey) ? "mobile-open" : ""}`} key={colKey}>
                  <header>
                    <span className={`column-dot ${tone || "teal"}`} />
                    <strong>{colLabel}</strong>
                    <b>{colItems.length}</b>
                    <button
                      type="button"
                      className="mobile-stage-toggle"
                      aria-expanded={mobileOpenColumn === colKey || (mobileOpenColumn === null && boardColumns[0]?.[0] === colKey)}
                      aria-controls={`folder-stage-${colKey}`}
                      onClick={() => setMobileOpenColumn((current) => (current === colKey || (current === null && boardColumns[0]?.[0] === colKey)) ? "" : colKey)}
                    >
                      <span className={`column-dot ${tone || "teal"}`} />
                      <strong>{colLabel}</strong>
                      <b>{colItems.length}</b>
                      <ChevronDown size={18} />
                    </button>
                  </header>
                  <label className="column-search section-search">
                    <Search size={14} />
                    <input
                      type="search"
                      value={sectionSearch}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSectionSearches((current) => ({
                          ...current,
                          [sectionSearchKey]: value,
                        }));
                      }}
                      placeholder={`Search ${colLabel}...`}
                      aria-label={`Search ${colLabel} briefs`}
                    />
                  </label>
                  <div className="column-cards" id={`folder-stage-${colKey}`}>
                    {colItems.map((task) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        writers={writers}
                        users={users}
                        onOpen={onOpen}
                        onAssign={onAssign}
                      />
                    ))}
                    {!colItems.length && (
                      <div className="column-empty">
                        {sectionQuery ? <Search size={18} /> : <Check size={18} />}
                        <span>{sectionQuery ? "No matching briefs" : "No briefs in this column"}</span>
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <TaskList
            tasks={folderTasks}
            writers={writers}
            users={users}
            onOpen={onOpen}
            onAssign={onAssign}
          />
        )}
      </div>
    );
  }

  // Initial Standard Rectangular Folder View with minimal icons
  return (
    <div className="folder-grid">
      {folders.map((folder) => {
        const count = tasks.filter((task) => matchesBrandFolder(task, folder)).length;
        return (
          <button
            key={folder.id}
            className="folder-card"
            onClick={() => {
              setActiveFolderId(folder.id);
              setGroupBy(folder.states.length > 1 ? "state" : "category");
            }}
          >
            <div className="folder-card-header">
              <div className="folder-title-row">
                <Folder size={17} style={{ color: folder.color }} />
                <h3>{folder.name}</h3>
              </div>
              <span className="folder-count-badge" style={{ background: count > 0 ? folder.color : "#64748b" }}>
                {count} {count === 1 ? "brief" : "briefs"}
              </span>
            </div>
            {folder.subtitle && (
              <div className="folder-card-body">
                <p>{folder.subtitle}</p>
              </div>
            )}
            <div className="folder-card-footer">
              <span>Open &rarr;</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function TaskList({ tasks = [], role, writers = [], editors = [], users = [], canAssignEditor = false, onOpen, onAssign, onAssignEditor }) {
  return (
    <section className="task-list panel">
      <table>
        <thead>
          <tr>
            <th>Task & Hook</th>
            <th>Brief</th>
            <th>Owner</th>
            <th>Priority</th>
            <th>Content type</th>
            <th>References</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const isVideoTask = ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested", "approval_pending", "approved"].includes(task.state);
            const editor = (users || []).find((user) => user.id === task.editorId);
            const writer = (users || []).find((user) => user.id === (task.scriptOwnerId || task.contentOwnerId));

            return (
              <tr key={task.id} onClick={() => onOpen(task)}>
                <td>
                  <strong>{task.title}</strong>
                  <span>{task.product} · Hook: <em>{task.hookName || "Not set"}</em></span>
                </td>
                <td><BriefBadge task={task} /><span className="source">{sourceSheet(task)}</span></td>
                <td>
                  {isVideoTask
                    ? (canAssignEditor && onAssignEditor
                        ? <EditorSelect task={task} editors={editors} onChange={onAssignEditor} compact />
                        : <span className="inline-owner"><Avatar person={editor} small />{editor?.name || "Unassigned"}</span>)
                    : role === "content"
                      ? <OwnerSelect task={task} writers={writers} onChange={onAssign} compact />
                      : <span className="inline-owner"><Avatar person={writer} small />{writer?.name || "Unassigned"}</span>}
                </td>
                <td><Priority value={task.priority} /></td>
                <td>{task.contentType}</td>
                <td><CardReferences references={task.references || []} /></td>
                <td><Status state={task.state} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!tasks.length && (
        <div className="empty-results">
          <Search size={22} />
          <strong>No matching tasks</strong>
          <span>Try another search or filter.</span>
        </div>
      )}
    </section>
  );
}

function buildAdminTimeline(task, users = []) {
  if (!task) return [];
  const items = [];
  const resolveUserName = (id, fallback) => {
    if (!id) return fallback || "Unassigned";
    const found = (users || []).find((u) => u.id === id);
    return found?.name || fallback || id;
  };

  const stageLabelFor = (stage) => {
    switch (stage) {
      case "draft": return "Brand Brief Draft";
      case "social_research": return "Writer Queue";
      case "script_approval_pending": return "Script Delivered to Brand";
      case "script_changes_requested": return "Script Changes Requested";
      case "editing_queue": return "Brand Script Approved";
      case "editing_in_progress": return "Editor Working";
      case "approval_pending": return "Video Delivered to Brand";
      case "changes_requested": return "Video Changes Requested";
      case "performance_changes_requested": return "Perf Requested Changes";
      case "approved": return "Brand Video Approved";
      case "ready_for_performance": return "Masterlink Delivered";
      case "published": return "Live in Market";
      default: return STATE[stage]?.label || String(stage || "").replace(/_/g, " ");
    }
  };

  if (task.brandBriefCreatedAt) {
    items.push({
      id: "brief-created",
      at: task.brandBriefCreatedAt,
      kind: "stage",
      title: "Brand Created",
      assignee: resolveUserName(task.brandOwnerId || task.creatorId, "Brand Team"),
    });
  }

  (task.stageHistory || []).forEach((entry, index) => {
    if (!entry?.at) return;
    if (entry.action === "assignment_change") {
      items.push({
        id: `assign-hist-${index}-${entry.at}`,
        at: entry.at,
        kind: "assignment",
        title: entry.role === "editor" ? "Editor Assigned" : "Writer Assigned",
        assignee: `${entry.fromName || "Unassigned"} -> ${entry.toName || "Unassigned"}`,
      });
      return;
    }
    items.push({
      id: `stage-hist-${index}-${entry.at}`,
      at: entry.at,
      kind: "stage",
      title: stageLabelFor(entry.stage),
      assignee: entry.actor || "System",
    });
  });

  (task.assignmentHistory || []).forEach((entry, index) => {
    const alreadyLogged = items.some(
      (item) => item.kind === "assignment" && item.at === entry.at
    );
    if (!alreadyLogged && entry.at) {
      items.push({
        id: entry.id || `assign-rec-${index}-${entry.at}`,
        at: entry.at,
        kind: "assignment",
        title: entry.type === "editor" ? "Editor Assigned" : "Writer Assigned",
        assignee: `${entry.fromName || "Unassigned"} -> ${entry.toName || "Unassigned"}`,
      });
    }
  });

  if (items.length <= 1) {
    if (task.scriptSubmittedAt) {
      items.push({
        id: "script-sub",
        at: task.scriptSubmittedAt,
        kind: "stage",
        title: "Script Delivered to Brand",
        assignee: resolveUserName(task.scriptOwnerId || task.contentOwnerId, "Writer"),
      });
    }
    if (task.editingStartedAt) {
      items.push({
        id: "edit-start",
        at: task.editingStartedAt,
        kind: "stage",
        title: "Editor Assigned",
        assignee: resolveUserName(task.editorId, "Editor"),
      });
    }
    if (task.finalVideoSubmittedAt) {
      items.push({
        id: "final-vid",
        at: task.finalVideoSubmittedAt,
        kind: "stage",
        title: "Masterlink Delivered",
        assignee: resolveUserName(task.finalVideoSubmittedById || task.editorId, "Video Team"),
      });
    }
    if (task.publishedAt) {
      items.push({
        id: "live-at",
        at: task.publishedAt,
        kind: "stage",
        title: "Live in Market",
        assignee: resolveUserName(task.publisherId, "Performance Team"),
      });
    }
  }

  return items
    .filter((item) => item.at)
    .sort((left, right) => new Date(left.at) - new Date(right.at));
}

function OpsAdminWorkspace({
  tasks = [],
  users = [],
  writers = [],
  editors = [],
  onAssign,
  onAssignEditor,
  onBrandDecision,
  onOpenDrawer,
}) {
  const [selectedTaskId, setSelectedTaskId] = useState(null);

  useEffect(() => {
    if (selectedTaskId && !tasks.some((t) => t.id === selectedTaskId)) {
      setSelectedTaskId(null);
    }
  }, [tasks, selectedTaskId]);

  const activeTask = selectedTaskId ? (tasks.find((t) => t.id === selectedTaskId) || null) : null;
  const timeline = useMemo(() => buildAdminTimeline(activeTask, users), [activeTask, users]);

  if (!tasks.length) {
    return (
      <div className="empty-results panel" style={{ padding: "40px" }}>
        <Search size={24} />
        <strong>No matching briefs</strong>
        <span>Adjust your filters or search to inspect brief timelines and content.</span>
      </div>
    );
  }

  // Sheet-like UI when no row is selected; clicking a row hides the sheet and opens the split view
  if (!activeTask) {
    return (
      <section className="admin-sheet panel">
        <div className="admin-sheet-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Hook Name</th>
                <th>Priority</th>
                <th>Product & Category</th>
                <th>Brief</th>
                <th>Writer</th>
                <th>Editor</th>
                <th>Status</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const rowWriter = (users || []).find((u) => u.id === (task.scriptOwnerId || task.contentOwnerId));
                const rowEditor = (users || []).find((u) => u.id === task.editorId);
                const updatedAt = task.updatedAt || task.brandBriefCreatedAt;
                return (
                  <tr
                    key={task.id}
                    className="admin-sheet-row"
                    onClick={() => setSelectedTaskId(task.id)}
                  >
                    <td className="admin-sheet-id">{task.id}</td>
                    <td>
                      <strong>{task.hookName || task.title}</strong>
                      {task.hookName && task.title && task.hookName !== task.title && (
                        <small>{task.title}</small>
                      )}
                    </td>
                    <td><Priority value={task.priority} /></td>
                    <td>
                      <strong>{task.product}</strong>
                      <small>{task.category} · {task.contentType}</small>
                    </td>
                    <td><BriefBadge task={task} /></td>
                    <td>{rowWriter?.name || "Unassigned"}</td>
                    <td>{rowEditor?.name || "Unassigned"}</td>
                    <td><Status state={task.state} /></td>
                    <td className="admin-sheet-date">{updatedAt ? formatDateTime(updatedAt) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  const writer = (users || []).find((u) => u.id === (activeTask.scriptOwnerId || activeTask.contentOwnerId));
  const editor = (users || []).find((u) => u.id === activeTask.editorId);
  const masterlinkUrl = activeTask.finalVideoArchive?.webViewLink || activeTask.finalVideoUrl || "";
  const isVideoPhase = ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested", "approval_pending", "approved", "ready_for_performance", "published"].includes(activeTask.state);

  return (
    <section className="admin-ops-workspace">
      <div className="admin-split-topbar panel">
        <button
          type="button"
          className="button"
          onClick={() => setSelectedTaskId(null)}
        >
          <ChevronLeft size={16} /> Back to Sheet
        </button>
        <div className="admin-split-title">
          <strong>{activeTask.hookName || activeTask.title}</strong>
          <Priority value={activeTask.priority} />
          <Status state={activeTask.state} />
        </div>
      </div>

      {/* 2-Portion Split Screen */}
      <div className="admin-split-pane">
        {/* Left Portion: Clean Vertical Timeline */}
        <div className="admin-timeline-panel panel">
          <div className="section-title" style={{ marginBottom: "14px" }}>
            <h3>Timeline</h3>
            <span className="eyebrow">{timeline.length} steps</span>
          </div>

          <div className="admin-vertical-timeline">
            {timeline.map((item) => (
              <div key={item.id} className={`admin-timeline-node ${item.kind}`}>
                <div className="admin-timeline-marker" />
                <div className="admin-timeline-card">
                  <div className="admin-timeline-head">
                    <strong>{item.title}</strong>
                    <time>{formatDateTime(item.at)}</time>
                  </div>
                  <div className="admin-timeline-assignee">{item.assignee}</div>
                </div>
              </div>
            ))}
            {!timeline.length && (
              <p className="muted">No timeline events recorded yet.</p>
            )}
          </div>
        </div>

        {/* Right Portion: Tab Content (Videos, Script, References, Comments, Assignment) */}
        <div className="admin-content-panel panel">
            <div className="admin-content-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "6px" }}>
                  <TaskHeaderBadges task={activeTask} />
                  <Status state={activeTask.state} />
                </div>
                <h2 style={{ margin: "0 0 4px", fontSize: "18px" }}>{activeTask.title}</h2>
                <p style={{ margin: 0, fontSize: "13px", color: "#64748b" }}>
                  {activeTask.product} · {activeTask.category} · Hook: <strong>{activeTask.hookName || "Not set"}</strong>
                </p>
              </div>
              <button
                type="button"
                className="button"
                onClick={() => onOpenDrawer(activeTask)}
              >
                Open Full Drawer
              </button>
            </div>

            {/* Assignments */}
            <section className="detail-section">
              <div className="section-title"><h3>Assignments</h3></div>
              <div className="detail-grid">
                <div>
                  <label>Content Writer</label>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginTop: "4px" }}>
                    <span className="owner"><Avatar person={writer} small />{writer?.name || "Unassigned"}</span>
                    <OwnerSelect task={activeTask} writers={writers} onChange={onAssign} compact />
                  </div>
                </div>
                <div>
                  <label>Video Editor</label>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginTop: "4px" }}>
                    <span className="owner"><Avatar person={editor} small />{editor?.name || "Unassigned"}</span>
                    {isVideoPhase && onAssignEditor && (
                      <EditorSelect task={activeTask} editors={editors} onChange={onAssignEditor} compact />
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* Videos & Deliverables */}
            <section className="detail-section">
              <div className="section-title"><h3>Videos & Deliverables</h3></div>
              <VideoRevisionHistory task={activeTask} title="Video Cuts & Previews" showDates />
              <div style={{ display: "grid", gap: "8px", marginTop: "12px" }}>
                {masterlinkUrl && (
                  <DrawerAssetLink href={masterlinkUrl} label="Open Masterlink Folder" />
                )}
                {activeTask.scriptLink && (
                  <DrawerAssetLink href={activeTask.scriptLink} label="Open Script Doc" />
                )}
                {activeTask.liveUrl && (
                  <DrawerAssetLink href={activeTask.liveUrl} label="Open Live Ad Link" />
                )}
              </div>
            </section>

            {/* References */}
            <section className="detail-section">
              <div className="section-title">
                <h3>References</h3>
                <span className="eyebrow">{(activeTask.references || []).length} attached</span>
              </div>
              <div className="references">
                {(activeTask.references || []).length > 0 ? (
                  (activeTask.references || []).map((ref, index) => {
                    const href = extractReferenceUrl(ref);
                    return href ? (
                      <a href={href} target="_blank" rel="noreferrer" key={`${ref}-${index}`}>
                        <ExternalLink size={14} />{referenceDisplayName(href)}
                      </a>
                    ) : (
                      <span key={`${ref}-${index}`}><FileText size={14} />{ref}</span>
                    );
                  })
                ) : (
                  <span style={{ fontSize: "12px", color: "#8b928e", fontStyle: "italic" }}>No reference link attached</span>
                )}
              </div>
            </section>

            {/* Team Comments */}
            <TeamCommentHistory task={activeTask} showDates />

            {/* Pending Brand/Admin Approval Quick Gate */}
            {["script_approval_pending", "approval_pending"].includes(activeTask.state) && onBrandDecision && (
              <section className="detail-section">
                <div className="section-title"><h3>Pending Approval</h3></div>
                <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => onBrandDecision(activeTask.id, "approved", activeTask.state === "script_approval_pending" ? "script" : "video", "")}
                  >
                    <Check size={15} />
                    {activeTask.state === "script_approval_pending" ? "Approve Script" : "Approve Video"}
                  </button>
                </div>
              </section>
            )}
          </div>
      </div>
    </section>
  );
}

function getDriveEmbedUrl(url) {
  if (!url) return null;
  const match = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return `https://drive.google.com/file/d/${match[1]}/preview`;
  }
  return null;
}

function VideoDropzone({ file, onFileSelect, onClearFile, error }) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [preview, setPreview] = useState(null);
  const [validationError, setValidationError] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  };

  const selectVideoFile = (selected) => {
    if (!selected) return;
    if (!(selected.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(selected.name))) {
      setValidationError("Choose an MP4, MOV, or WebM video file.");
      return;
    }
    if (selected.size > MAX_REVIEW_VIDEO_MB * 1024 * 1024) {
      setValidationError(`Video files must be ${MAX_REVIEW_VIDEO_MB} MB or smaller.`);
      return;
    }
    setValidationError("");
    onFileSelect(selected);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    selectVideoFile(dropped);
  };

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0];
    selectVideoFile(selected);
  };

  return (
    <div style={{ marginBottom: "14px" }}>
      <label style={{ display: "block", marginBottom: "6px", fontSize: "12px", fontWeight: "600", color: "#111827" }}>
        Drop Video Cut (.mp4, .mov, .webm)
      </label>

      {file ? (
        <div style={{ border: "2px solid #10b981", borderRadius: "8px", background: "#f0fdf4", padding: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Film size={18} style={{ color: "#059669" }} />
              <div>
                <strong style={{ fontSize: "13px", color: "#065f46", display: "block" }}>{file.name}</strong>
                <span style={{ fontSize: "11px", color: "#047857" }}>
                  {(file.size / (1024 * 1024)).toFixed(1)} MB · Ready to send
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setValidationError("");
                onClearFile();
              }}
              style={{
                background: "#fee2e2",
                border: "1px solid #fca5a5",
                color: "#b91c1c",
                borderRadius: "4px",
                padding: "4px 8px",
                fontSize: "11px",
                fontWeight: "600",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px"
              }}
            >
              <X size={12} /> Remove
            </button>
          </div>

          {preview && (
            <div style={{ borderRadius: "6px", overflow: "hidden", background: "#000", maxHeight: "240px", display: "flex", justifyContent: "center" }}>
              <video
                src={preview}
                controls
                playsInline
                style={{ maxHeight: "240px", maxWidth: "100%", outline: "none" }}
              />
            </div>
          )}
        </div>
      ) : (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          style={{
            border: isDragOver ? "2px dashed #000" : "2px dashed #cbd5e1",
            borderRadius: "8px",
            background: isDragOver ? "#f1f5f9" : "#f8fafc",
            padding: "24px 16px",
            textAlign: "center",
            cursor: "pointer",
            transition: "all 0.15s ease",
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
            onChange={handleFileChange}
            style={{ display: "none" }}
          />
          <div style={{
            width: "44px",
            height: "44px",
            borderRadius: "50%",
            background: isDragOver ? "#e2e8f0" : "#ffffff",
            border: "1px solid #e2e8f0",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: "10px"
          }}>
            <UploadCloud size={22} style={{ color: isDragOver ? "#000" : "#64748b" }} />
          </div>
          <div style={{ fontSize: "13px", fontWeight: "600", color: "#0f172a" }}>
            Drag & drop video cut here
          </div>
          <div style={{ fontSize: "11px", color: "#64748b", marginTop: "4px" }}>
            or click to browse from device (MP4, MOV, WebM · up to {MAX_REVIEW_VIDEO_MB} MB)
          </div>
        </div>
      )}
      {(error || validationError) && (
        <span style={{ color: "#dc2626", fontSize: "11px", marginTop: "4px", display: "block" }}>
          {error || validationError}
        </span>
      )}
    </div>
  );
}

function DrawerAssetLink({ href, label, emptyLabel }) {
  if (!href) return <span className="muted">{emptyLabel}</span>;
  return (
    <a className="submitted-script" href={href} target="_blank" rel="noreferrer">
      <ExternalLink size={14} />{label}
    </a>
  );
}

function recordVideoRevisionAccess(taskId, version) {
  if (!taskId || !version?.id || version.id === "current-video") return;
  void fetch(`/api/tasks/${encodeURIComponent(taskId)}/video-access`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ versionId: version.id }),
    keepalive: true,
  }).catch(() => {});
}

function VideoRevisionHistory({ task, title = "Video Revisions", showDates = false }) {
  const storedVersions = [...(task.versions || [])].sort(
    (left, right) => (Number(right.number) || 0) - (Number(left.number) || 0)
  );
  const versions = storedVersions.length > 0
    ? storedVersions
    : (task.videoLink || task.videoAsset)
      ? [{
          id: "current-video",
          number: 1,
          videoUrl: task.videoLink,
          videoAsset: task.videoAsset,
          status: task.state === "approval_pending" ? "In review" : "Submitted",
          driveArchive: task.driveArchive,
        }]
      : [];

  if (!versions.length) {
    return <div className="video-revision-empty">No video cut uploaded</div>;
  }

  return (
    <div className="video-revision-history">
      <div className="video-revision-heading">
        <span className="drawer-field-label">{title}</span>
        <span className="eyebrow">{versions.length} revision{versions.length === 1 ? "" : "s"}</span>
      </div>
      {versions.map((version, index) => {
        const versionUrl = version.videoUrl || (index === 0 ? task.videoLink : "");
        const archive = version.driveArchive;
        const retentionCleaned = archive?.status === "trashed_after_retention";
        const driveEmbedUrl = getDriveEmbedUrl(versionUrl);
        const versionNumber = version.number || versions.length - index;
        return (
          <article className="video-revision-card" key={version.id || `${versionNumber}-${index}`}>
            <header>
              <strong>Revision {versionNumber}</strong>
              <span>
                {version.status || (index === 0 ? "Latest" : "Submitted")}
                {showDates && version.submittedAt ? ` · ${formatDateTime(version.submittedAt)}` : ""}
              </span>
            </header>

            {versionUrl && !retentionCleaned && (
              <div className="video-revision-player">
                {driveEmbedUrl ? (
                  <iframe
                    src={driveEmbedUrl}
                    title={`Video revision ${versionNumber}`}
                    allow="autoplay"
                    onLoad={() => recordVideoRevisionAccess(task.id, version)}
                  />
                ) : (
                  <video
                    src={versionUrl}
                    controls
                    playsInline
                    preload="metadata"
                    onPlay={() => recordVideoRevisionAccess(task.id, version)}
                  />
                )}
              </div>
            )}

            <div className="video-revision-meta">
              <span>
                {version.videoAsset?.name || `Submitted cut v${versionNumber}`}
                {version.videoAsset?.size ? ` · ${(version.videoAsset.size / (1024 * 1024)).toFixed(1)} MB` : ""}
              </span>
              {version.comment && <p><strong>Editor notes:</strong> {version.comment}</p>}
            </div>

            <div className="video-revision-links">
              {versionUrl && !retentionCleaned && (
                <a href={versionUrl} target="_blank" rel="noreferrer" onClick={() => recordVideoRevisionAccess(task.id, version)}>
                  Open submitted video <ExternalLink size={12} />
                </a>
              )}
              {archive?.status === "archived" && archive.webViewLink && (
                <a href={archive.webViewLink} target="_blank" rel="noreferrer" onClick={() => recordVideoRevisionAccess(task.id, version)}>
                  Open Drive archive <ExternalLink size={12} />
                </a>
              )}
            </div>

            {["pending_configuration", "pending_retry"].includes(archive?.status) && (
              <div className="video-revision-notice pending">Drive archive pending automatic retry.</div>
            )}
            {retentionCleaned && (
              <div className="video-revision-notice cleaned">
                Video removed after 15 days without interaction. Revision details remain available.
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function ScriptHandoffSection({ task, role, viewerId, onSubmitScript, onSubmitVideo, onRequestContentChanges, onSubmitFinalVideo, onRequestVideoChanges, onAddContent, onGoLive, onHold, onBrandDecision, onReleaseDraftBrief }) {
  const [hookName, setHookName] = useState(task?.hookName || "");
  const [scriptUrl, setScriptUrl] = useState(task?.scriptLink || "");
  const [videoFile, setVideoFile] = useState(null);
  const [videoUrl, setVideoUrl] = useState(
    ["changes_requested", "performance_changes_requested"].includes(task?.state) ? "" : task?.videoLink || ""
  );
  const [comment, setComment] = useState("");
  const [requestChangesOpen, setRequestChangesOpen] = useState(false);
  const [contentChangeComment, setContentChangeComment] = useState("");
  const [performanceChangesOpen, setPerformanceChangesOpen] = useState(false);
  const [performanceChangeTarget, setPerformanceChangeTarget] = useState("edit");
  const [performanceChangeComment, setPerformanceChangeComment] = useState("");
  const [addContentOpen, setAddContentOpen] = useState(false);
  const [additionalComments, setAdditionalComments] = useState("");
  const [addContentSubmitting, setAddContentSubmitting] = useState(false);

  if (!task || task.state === "draft") return null;

  // Brand Approval Action Gate - only Brand & Admin can approve/reject
  if ((role === "brand" || role === "administrator") && ["script_approval_pending", "approval_pending"].includes(task.state)) {
    const isScript = task.state === "script_approval_pending";
    return (
      <div className="script-form">
        {isScript && (
          <div>
            <span className="drawer-field-label">Content Team Script</span>
            <DrawerAssetLink
              href={task.scriptLink}
              label="Open submitted script"
              emptyLabel="No submitted script link is available."
            />
          </div>
        )}
        <label>
          <span>Decision Notes</span>
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Notes for the team..." />
        </label>
        <div className="script-actions">
          <button className="button changes" type="button" onClick={() => onBrandDecision(task.id, "changes_requested", isScript ? "script" : "video", comment)}>
            <MessageSquareWarning size={15} />Request changes
          </button>
          <button className="button primary" type="button" onClick={() => onBrandDecision(task.id, "approved", isScript ? "script" : "video", comment)}>
            <Check size={15} />{isScript ? "Approve Script" : "Approve Video"}
          </button>
        </div>
      </div>
    );
  }

  // Content Submission - only Content can prepare & submit scripts
  if (role === "content" && ["social_research", "script_changes_requested"].includes(task.state)) {
    const isSimilarVideo = task.workflowType === "similar_video" || Boolean(
      task.sourceTaskId && task.sourceInputs && task.additionalComments !== undefined
    );
    const sourceScriptUrl = task.sourceInputs?.scriptUrl || task.scriptLink || scriptUrl;

    if (isSimilarVideo) {
      return (
        <form className="script-form" onSubmit={(event) => {
          event.preventDefault();
          onSubmitScript(task, sourceScriptUrl, comment, hookName);
        }}>
          {task.sourceInputs?.scriptUrl || task.scriptLink ? (
            <div>
              <span className="drawer-field-label">Input Script</span>
              <DrawerAssetLink
                href={sourceScriptUrl}
                label="Open source script"
                emptyLabel="No source script is available."
              />
            </div>
          ) : (
            <label>
              <span>Input Script <small>(optional when references are attached)</small></span>
              <input
                type="url"
                value={scriptUrl}
                onChange={(event) => setScriptUrl(event.target.value)}
                placeholder="https://docs.google.com/document/d/..."
              />
            </label>
          )}
          <div>
            <span className="drawer-field-label">Performance Team Comments</span>
            <p className="summary">{task.additionalComments || "No additional comments provided."}</p>
          </div>
          <label>
            <span>Note for Video Team <small>(optional)</small></span>
            <input
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Add any production guidance for the Video Team..."
            />
          </label>
          <div className="script-actions">
            <button className="button primary" type="submit">
              <Send size={15} />Send to Video Team
            </button>
          </div>
        </form>
      );
    }

    return (
      <form className="script-form" onSubmit={(e) => { e.preventDefault(); onSubmitScript(task, scriptUrl, comment, hookName); }}>
        <label>
          <span>Hook Name</span>
          <input required maxLength={200} value={hookName} onChange={(e) => setHookName(e.target.value)} placeholder="Enter the hook name" />
        </label>
        <label>
          <span>Google Docs script link</span>
          <input type="url" required value={scriptUrl} onChange={(e) => setScriptUrl(e.target.value)} placeholder="https://docs.google.com/document/d/..." />
        </label>
        <label>
          <span>Note for Brand <small>(optional)</small></span>
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Instructions or questions for Brand..." />
        </label>
        <div className="script-actions">
          <button className="button primary" type="submit"><Send size={15} />Send script to Brand Team</button>
        </div>
      </form>
    );
  }

  // Video Submission - only Video editors can submit cuts (Drag & Drop or link)
  if ((role === "edit" || role === "video") && ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested"].includes(task.state)) {
    const previousVideoVersions = task.versions || [];
    const brandVideoFeedback = latestBrandVideoChangeRequest(task);

    return (
      <form className="script-form" onSubmit={(e) => {
        e.preventDefault();
        const payload = videoFile || videoUrl;
        if (!payload) return;
        onSubmitVideo(task, payload, comment);
      }}>
        {task.scriptLink && (
          <div style={{ marginBottom: "12px", padding: "10px 12px", background: "#f6f8f6", borderRadius: "4px", fontSize: "12px", display: "flex", alignItems: "center", justifyContent: "space-between", border: "1px solid #dfe3df" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "#2d312e" }}>
              <FileText size={14} style={{ color: "#2563eb" }} />
              <strong>Approved Script</strong>
            </span>
            <a href={task.scriptLink} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: "600", textDecoration: "none" }}>
              Open Google Doc <ExternalLink size={13} />
            </a>
          </div>
        )}

        {brandVideoFeedback && task.state === "changes_requested" && (
          <div style={{ padding: "12px", background: "#fff1f2", border: "1px solid #fecdd3", borderRadius: "6px", color: "#9f1239" }}>
            <span className="drawer-field-label" style={{ color: "#9f1239" }}>Brand Change Request</span>
            <p style={{ margin: "5px 0 0", fontSize: "13px", lineHeight: 1.5 }}>
              {brandVideoFeedback.decisionComment}
            </p>
            {brandVideoFeedback.decidedBy && (
              <small style={{ display: "block", marginTop: "6px", color: "#be123c" }}>
                Requested by {brandVideoFeedback.decidedBy}
                {role === "administrator" && brandVideoFeedback.decidedAt ? ` · ${formatDateTime(brandVideoFeedback.decidedAt)}` : ""}
              </small>
            )}
          </div>
        )}

        {previousVideoVersions.length > 0 && (
          <div style={{ display: "grid", gap: "10px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="drawer-field-label">Previously Submitted Videos</span>
              <span className="eyebrow">{previousVideoVersions.length} version{previousVideoVersions.length === 1 ? "" : "s"}</span>
            </div>
            {previousVideoVersions.map((version, index) => {
              const versionUrl = version.videoUrl || (index === 0 ? task.videoLink : "");
              const driveEmbedUrl = getDriveEmbedUrl(versionUrl);
              const archive = version.driveArchive;
              const retentionCleaned = archive?.status === "trashed_after_retention";
              return (
                <div key={version.id || `${version.number}-${index}`} style={{ padding: "12px", border: "1px solid #dfe3df", borderRadius: "6px", background: "#f8fafc" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", marginBottom: "8px" }}>
                    <strong style={{ fontSize: "12px" }}>Version {version.number || previousVideoVersions.length - index}</strong>
                    <span style={{ fontSize: "11px", color: "#64748b" }}>
                      {(index === 0 && task.state === "changes_requested" ? "Changes requested" : version.status) || "Submitted"}
                      {role === "administrator" && version.submittedAt ? ` · ${formatDateTime(version.submittedAt)}` : ""}
                    </span>
                  </div>
                  {versionUrl && !retentionCleaned && (
                    <div style={{ background: "#000", borderRadius: "6px", overflow: "hidden", maxHeight: "260px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {driveEmbedUrl ? (
                        <iframe
                          src={driveEmbedUrl}
                          title={`Submitted video version ${version.number || previousVideoVersions.length - index}`}
                          style={{ width: "100%", height: "240px", border: 0 }}
                          allow="autoplay"
                        />
                      ) : (
                        <video src={versionUrl} controls playsInline preload="metadata" style={{ maxWidth: "100%", maxHeight: "260px" }} />
                      )}
                    </div>
                  )}
                  {version.comment && (
                    <div style={{ marginTop: "8px", fontSize: "12px", color: "#475569" }}>
                      <strong>Editor notes:</strong> {version.comment}
                    </div>
                  )}
                  {versionUrl && !retentionCleaned && (
                    <a href={versionUrl} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: "4px", marginTop: "8px", fontSize: "12px", fontWeight: 600 }}>
                      Open submitted video <ExternalLink size={12} />
                    </a>
                  )}
                  {archive?.status === "archived" && archive.webViewLink && (
                    <a href={archive.webViewLink} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: "4px", marginTop: "8px", marginLeft: versionUrl ? "12px" : 0, fontSize: "12px", fontWeight: 600 }}>
                      Open Drive archive <ExternalLink size={12} />
                    </a>
                  )}
                  {["pending_configuration", "pending_retry"].includes(archive?.status) && (
                    <div style={{ marginTop: "8px", fontSize: "11px", color: "#92400e" }}>
                      Drive archive pending automatic retry.
                    </div>
                  )}
                  {retentionCleaned && (
                    <div style={{ marginTop: "8px", fontSize: "11px", color: "#64748b" }}>
                      Video cleaned up after 15 days without use. The iteration metadata remains in the log.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <VideoDropzone
          file={videoFile}
          onFileSelect={(f) => { setVideoFile(f); setVideoUrl(""); }}
          onClearFile={() => setVideoFile(null)}
        />

        {!videoFile && (
          <label style={{ marginTop: "4px" }}>
            <span>Or paste Video Cut Link</span>
            <input
              type="url"
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              placeholder="https://drive.google.com/file/d/... or https://..."
            />
          </label>
        )}

        <label>
          <span>Editor Notes <small>(optional)</small></span>
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Aspect ratio, duration, audio notes..." />
        </label>
        {requestChangesOpen && (
          <label className="content-change-request">
            <span>Comments for Content Team</span>
            <input
              autoFocus
              required
              value={contentChangeComment}
              onChange={(event) => setContentChangeComment(event.target.value)}
              placeholder="Explain what must be revised in the script..."
            />
          </label>
        )}
        <div className="script-actions">
          {requestChangesOpen ? (
            <>
              <button
                className="button"
                type="button"
                onClick={() => {
                  setRequestChangesOpen(false);
                  setContentChangeComment("");
                }}
              >
                Cancel
              </button>
              <button
                className="button changes"
                type="button"
                disabled={!contentChangeComment.trim()}
                onClick={() => onRequestContentChanges(task, contentChangeComment.trim())}
              >
                <MessageSquareWarning size={15} />Send back to Content
              </button>
            </>
          ) : (
            <button className="button changes" type="button" onClick={() => setRequestChangesOpen(true)}>
              <MessageSquareWarning size={15} />Request changes
            </button>
          )}
          <button className="button primary" type="submit" disabled={!videoFile && !videoUrl}>
            <Video size={15} />Send cut to Brand for approval
          </button>
        </div>
      </form>
    );
  }

  // After Brand approval, any Video Team member or editing manager can complete the final handoff.
  if ((role === "edit" || role === "video") && task.state === "approved") {
    return <FinalVideoForm task={task} onSubmit={onSubmitFinalVideo} />;
  }

  if (task.state === "approved") {
    return (
      <div className="submitted-script">
        <Check size={18} />
        <div>
          <strong>Video Approved by Brand</strong>
          <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#4f5551" }}>
            Waiting for the assigned editor to submit the high-quality Google Drive link for the Performance Team.
          </p>
          {task.videoLink && <a href={task.videoLink} target="_blank" rel="noreferrer">Review Cut <ExternalLink size={13} /></a>}
          {task.scriptLink && <a href={task.scriptLink} target="_blank" rel="noreferrer">Approved Script <ExternalLink size={13} /></a>}
        </div>
      </div>
    );
  }

  // A live winner can seed a new Content Team brief without changing the live card.
  if (role === "performance" && task.state === "published") {
    const masterlinkUrl = task.finalVideoArchive?.webViewLink || task.finalVideoUrl || task.videoLink;
    return (
      <div className="script-form">
        <div>
          <span className="drawer-field-label">Masterlink Folder</span>
          <DrawerAssetLink href={masterlinkUrl} label="Open Masterlink Folder" emptyLabel="No masterlink folder is available." />
        </div>
        {addContentOpen && (
          <label>
            <span>Additional comments</span>
            <textarea
              autoFocus
              required
              maxLength={4000}
              value={additionalComments}
              onChange={(event) => setAdditionalComments(event.target.value)}
              placeholder="Describe the similar content, variations, hooks, or angles the Content Team should create..."
            />
          </label>
        )}
        <div className="script-actions">
          {addContentOpen ? (
            <>
              <button
                className="button"
                type="button"
                onClick={() => {
                  setAddContentOpen(false);
                  setAdditionalComments("");
                }}
              >
                Cancel
              </button>
              <button
                className="button primary"
                type="button"
                disabled={!additionalComments.trim() || addContentSubmitting}
                onClick={async () => {
                  setAddContentSubmitting(true);
                  try {
                    await onAddContent(task, additionalComments.trim());
                  } finally {
                    setAddContentSubmitting(false);
                  }
                }}
              >
                <Plus size={15} />{addContentSubmitting ? "Sending..." : "Send to Content Team"}
              </button>
            </>
          ) : (
            <button className="button primary" type="button" onClick={() => setAddContentOpen(true)}>
              <Plus size={15} />Add content
            </button>
          )}
        </div>
      </div>
    );
  }

  // Performance Go Live - only Performance can launch campaigns
  if (role === "performance" && ["ready_for_performance", "publishing_failed", "performance_changes_requested"].includes(task.state)) {
    const isReadyForLive = task.state === "ready_for_performance";
    const isVideoRedoPending = task.state === "performance_changes_requested";
    const latestVersion = [...(task.versions || [])].sort(
      (left, right) => (Number(right.number) || 0) - (Number(left.number) || 0)
    )[0];
    const previewVideoUrl = task.videoLink || latestVersion?.videoUrl || "";
    const previewDriveEmbedUrl = getDriveEmbedUrl(previewVideoUrl);
    return (
      <div className="script-form">
        <div>
          <span className="drawer-field-label">Final Approved Video Preview</span>
          {previewVideoUrl ? (
            <div className="video-revision-player" style={{ marginTop: "6px" }}>
              {previewDriveEmbedUrl ? (
                <iframe
                  src={previewDriveEmbedUrl}
                  title="Final approved video preview"
                  allow="autoplay"
                />
              ) : (
                <video
                  src={previewVideoUrl}
                  controls
                  playsInline
                  preload="metadata"
                >
                  Your browser does not support the video tag.
                </video>
              )}
            </div>
          ) : (
            <div style={{ padding: "14px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px", color: "#64748b", fontSize: "12px", marginTop: "6px" }}>
              No approved video preview is available.
            </div>
          )}
        </div>
        {isVideoRedoPending ? (
          <div style={{ padding: "10px 12px", background: "#fff1f2", border: "1px solid #fecdd3", borderRadius: "8px", color: "#9f1239", fontSize: "12px" }}>
            Waiting for the Video Team to submit a corrected cut for Brand approval.
          </div>
        ) : (
          <>
            {performanceChangesOpen && (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px", padding: "12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
                <div>
                  <span className="drawer-field-label" style={{ display: "block", marginBottom: "6px" }}>Send changes to</span>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      type="button"
                      className={`button ${performanceChangeTarget === "edit" ? "primary" : ""}`}
                      onClick={() => setPerformanceChangeTarget("edit")}
                    >
                      Edit (Video Team)
                    </button>
                    <button
                      type="button"
                      className={`button ${performanceChangeTarget === "content" ? "primary" : ""}`}
                      onClick={() => setPerformanceChangeTarget("content")}
                    >
                      Content (Content Team)
                    </button>
                  </div>
                </div>
                <label>
                  <span>{performanceChangeTarget === "content" ? "Comments for Content Team" : "Comments for Edit / Video Team"}</span>
                  <textarea
                    autoFocus
                    required
                    rows={3}
                    maxLength={4000}
                    value={performanceChangeComment}
                    onChange={(event) => setPerformanceChangeComment(event.target.value)}
                    placeholder={
                      performanceChangeTarget === "content"
                        ? "Explain what needs to be changed in the script or content..."
                        : "Explain what needs to be corrected in the video edit..."
                    }
                  />
                </label>
              </div>
            )}
            <div className="script-actions">
              {isReadyForLive && (performanceChangesOpen ? (
                <>
                  <button
                    className="button"
                    type="button"
                    onClick={() => {
                      setPerformanceChangesOpen(false);
                      setPerformanceChangeTarget("edit");
                      setPerformanceChangeComment("");
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    className="button changes"
                    type="button"
                    disabled={!performanceChangeComment.trim()}
                    onClick={() => onRequestVideoChanges(task, performanceChangeComment.trim(), performanceChangeTarget)}
                  >
                    <MessageSquareWarning size={15} />
                    {performanceChangeTarget === "content" ? "Send changes to Content Team" : "Send changes to Edit Team"}
                  </button>
                </>
              ) : (
                <button className="button changes" type="button" onClick={() => setPerformanceChangesOpen(true)}>
                  <MessageSquareWarning size={15} />Request changes
                </button>
              ))}
              {!performanceChangesOpen && (
                <button className="button primary" type="button" onClick={() => onGoLive(task)}>
                  <Rocket size={15} />Go Live
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  // Default Asset Preview
  return (
    <div className="submitted-script">
      <Check size={18} />
      <div>
        <strong>{task.state === "approved" ? "Approved Deliverables" : "Delivered Assets"}</strong>
        {task.scriptLink && <a href={task.scriptLink} target="_blank" rel="noreferrer">Open Google Doc <ExternalLink size={13} /></a>}
        {task.videoLink && <a href={task.videoLink} target="_blank" rel="noreferrer">Open Google Drive Video <ExternalLink size={13} /></a>}
        {task.liveUrl && <a href={task.liveUrl} target="_blank" rel="noreferrer">View Live Ad Link <ExternalLink size={13} /></a>}
      </div>
    </div>
  );
}

function Drawer({
  task,
  role,
  viewerId,
  users = [],
  writers = [],
  editors = [],
  canAssignEditor = false,
  isManager = false,
  isAdmin = false,
  onClose,
  onAssign,
  onAssignEditor,
  onSubmitScript,
  onSubmitVideo,
  onRequestContentChanges,
  onSubmitFinalVideo,
  onRequestVideoChanges,
  onAddContent,
  onGoLive,
  onHold,
  onBrandDecision,
  onReleaseDraftBrief,
}) {
  const [tab, setTab] = useState("overview");
  const [drawerDecisionComment, setDrawerDecisionComment] = useState("");
  const canViewAuditTabs = Boolean(isAdmin);
  const showDrawerTabs = Boolean(isAdmin || isManager);
  const availableTabs = isAdmin ? ["overview", "timing", "activity"] : ["overview"];

  useEffect(() => {
    if (!isAdmin && tab !== "overview") {
      setTab("overview");
    }
  }, [isAdmin, tab]);

  if (!task) return null;
  const isPerformanceView = role === "performance";
  const writer = (users || []).find((person) => person.id === (task.scriptOwnerId || task.contentOwnerId));
  const editor = (users || []).find((person) => person.id === task.editorId);
  const isVideoTask = ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested", "approval_pending", "approved"].includes(task.state);
  const metrics = computePipelineMetrics(task);

  const hasActiveAction =
    ((role === "brand" || role === "administrator") && ["script_approval_pending", "approval_pending"].includes(task.state)) ||
    (role === "content" && ["social_research", "script_changes_requested"].includes(task.state)) ||
    ((role === "edit" || role === "video") && ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested", "approved"].includes(task.state)) ||
    (role === "performance" && ["ready_for_performance", "publishing_failed", "performance_changes_requested", "published"].includes(task.state));
  const hasDeliveredAssets = Boolean(task.scriptLink || task.videoLink || task.liveUrl);
  const shouldShowActions = task.state !== "draft" && (hasActiveAction || hasDeliveredAssets);
  const contentSubmission = (task.approvals || []).find((approval) => approval.type === "script");
  const videoSubmission = (task.approvals || []).find((approval) => approval.type === "video");

  const referencesSection = (
    <section className="detail-section">
      <div className="section-title">
        <h3>References</h3>
        <span className="eyebrow">{(task.references || []).length} attached</span>
      </div>
      <div className="references">
        {(task.references || []).length > 0 ? (
          (task.references || []).map((ref, index) => {
            const href = extractReferenceUrl(ref);
            return href ? (
              <a href={href} target="_blank" rel="noreferrer" key={`${ref}-${index}`}>
                <ExternalLink size={14} />{referenceDisplayName(href)}
              </a>
            ) : (
              <span key={`${ref}-${index}`}><FileText size={14} />{ref}</span>
            );
          })
        ) : (
          <span style={{ fontSize: "12px", color: "#8b928e", fontStyle: "italic" }}>No reference link attached</span>
        )}
      </div>
    </section>
  );

  const upstreamCommentsSection = <TeamCommentHistory task={task} showDates={isAdmin} />;

  return (
    <>
      <button className="drawer-backdrop" onClick={onClose} aria-label="Close task details" />
      <aside className="drawer">
        <header className="drawer-head">
          <div>
            <span className="eyebrow">{task.category}</span>
            <TaskHeaderBadges task={task} />
            <h2>{task.title}</h2>
            <p>{task.product} · Hook: <strong>{task.hookName || "Not set"}</strong></p>
          </div>
          <button className="close-button" onClick={onClose}><X /></button>
        </header>
        {showDrawerTabs && (
          <nav className="drawer-tabs">
            {availableTabs.map((item) => (
              <button className={tab === item ? "active" : ""} onClick={() => setTab(item)} key={item}>{item}</button>
            ))}
          </nav>
        )}
        <div className="drawer-body">
          {tab === "overview" && (
            <>
              {/* Universal information order: references, upstream comments, then team input. */}
              {referencesSection}
              {!isPerformanceView && upstreamCommentsSection}

              {(task.sourceInputs?.videoUrl || (!isPerformanceView && task.sourceInputs?.scriptUrl) || task.sourceInputs?.liveUrl) && (
                <section className="detail-section">
                  <div className="section-title">
                    <h3>Source Inputs from Live Campaign</h3>
                  </div>
                  <div className="script-form">
                    {task.sourceInputs?.videoUrl && (
                      <DrawerAssetLink href={task.sourceInputs.videoUrl} label="Open source video" />
                    )}
                    {!isPerformanceView && task.sourceInputs?.scriptUrl && (
                      <DrawerAssetLink href={task.sourceInputs.scriptUrl} label="Open source script" />
                    )}
                    {task.sourceInputs?.liveUrl && (
                      <DrawerAssetLink href={task.sourceInputs.liveUrl} label="Open live campaign" />
                    )}
                  </div>
                </section>
              )}

              {/* Video Team input follows references and upstream comments. */}
              {task.state === "approval_pending" && (
                <section className="detail-section" style={{ border: "2px solid #111827", borderRadius: "8px", padding: "16px", background: "#ffffff" }}>
                  <div className="section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Film size={18} style={{ color: "#111827" }} />
                      <h3 style={{ margin: 0, fontSize: "15px", fontWeight: "700" }}>Video Cut from Editor</h3>
                      <span className="eyebrow" style={{ background: "#fef3c7", color: "#92400e", padding: "2px 8px", borderRadius: "4px", fontWeight: "700", fontSize: "11px" }}>
                        Pending Brand Approval
                      </span>
                    </div>
                    <Status state={task.state} />
                  </div>

                  <VideoRevisionHistory task={task} showDates={isAdmin} />
                  <div hidden>
                  {/* Legacy latest-only preview; revision history above is the visible review surface. */}
                  {task.videoLink ? (
                    <div style={{ background: "#000000", borderRadius: "6px", overflow: "hidden", margin: "10px 0", maxHeight: "420px", display: "flex", justifyContent: "center", alignItems: "center" }}>
                      {getDriveEmbedUrl(task.videoLink) ? (
                        <iframe
                          src={getDriveEmbedUrl(task.videoLink)}
                          style={{ width: "100%", height: "360px", border: "0" }}
                          allow="autoplay"
                        />
                      ) : (
                        <video
                          src={task.videoLink}
                          controls
                          playsInline
                          preload="metadata"
                          style={{ maxHeight: "420px", maxWidth: "100%", outline: "none" }}
                        >
                          Your browser does not support the video tag.
                        </video>
                      )}
                    </div>
                  ) : (
                    <div style={{ padding: "20px", background: "#f8fafc", borderRadius: "6px", textAlign: "center", color: "#64748b", fontSize: "13px" }}>
                      No video cut uploaded
                    </div>
                  )}

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "8px 0 12px", fontSize: "12px", color: "#475569" }}>
                    <span>
                      {task.videoAsset?.name ? `File: ${task.videoAsset.name}` : "Submitted cut"}
                      {task.videoAsset?.size ? ` · ${(task.videoAsset.size / (1024 * 1024)).toFixed(1)} MB` : ""}
                    </span>
                    {task.videoLink && (
                      <a href={task.videoLink} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: "600", textDecoration: "none" }}>
                        Open in new tab <ExternalLink size={12} />
                      </a>
                    )}
                  </div>

                  {task.driveArchive?.status === "archived" && task.driveArchive.webViewLink && (
                    <div style={{ margin: "0 0 12px" }}>
                      <DrawerAssetLink href={task.driveArchive.webViewLink} label="Open logged iteration in Drive" />
                    </div>
                  )}
                  </div>

                  {videoSubmission?.comment && (
                    <div style={{ padding: "10px 12px", marginBottom: "12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px" }}>
                      <span className="drawer-field-label">Video Team Comments</span>
                      <p className="summary" style={{ margin: "5px 0 0" }}>{videoSubmission.comment}</p>
                    </div>
                  )}

                  {(role === "brand" || role === "administrator") ? (
                    <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: "12px", marginTop: "10px" }}>
                      <label style={{ display: "block", marginBottom: "8px" }}>
                        <span style={{ display: "block", fontSize: "12px", fontWeight: "600", marginBottom: "4px" }}>Decision Notes</span>
                        <input
                          value={drawerDecisionComment}
                          onChange={(e) => setDrawerDecisionComment(e.target.value)}
                          placeholder="Notes for the video editor..."
                          style={{ width: "100%", padding: "8px 10px", fontSize: "13px", border: "1px solid #cbd5e1", borderRadius: "4px" }}
                        />
                      </label>
                      <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "8px" }}>
                        <button
                          className="button changes"
                          type="button"
                          onClick={() => onBrandDecision(task.id, "changes_requested", "video", drawerDecisionComment)}
                        >
                          <MessageSquareWarning size={15} />Request changes
                        </button>
                        <button
                          className="button primary"
                          type="button"
                          onClick={() => onBrandDecision(task.id, "approved", "video", drawerDecisionComment)}
                        >
                          <Check size={15} />Approve Video
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ padding: "8px 12px", background: "#f8fafc", borderRadius: "4px", fontSize: "12px", color: "#475569", border: "1px solid #e2e8f0" }}>
                      Submitted for Brand Review · Waiting for Brand approval
                    </div>
                  )}
                </section>
              )}

              {/* Approved Video Team output follows references and comments. */}
              {task.state === "approved" && (
                <section className="detail-section" style={{ border: "2px solid #10b981", borderRadius: "8px", padding: "16px", background: "#ecfdf5" }}>
                  <div className="section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Check size={18} style={{ color: "#065f46" }} />
                      <h3 style={{ margin: 0, fontSize: "15px", fontWeight: "700", color: "#065f46" }}>Video Approved by Brand</h3>
                      <span className="eyebrow" style={{ background: "#d1fae5", color: "#065f46", padding: "2px 8px", borderRadius: "4px", fontWeight: "700", fontSize: "11px" }}>
                        Ready for Performance Delivery
                      </span>
                    </div>
                    <Status state={task.state} />
                  </div>

                  <VideoRevisionHistory task={task} title="All Submitted Revisions" showDates={isAdmin} />
                  {task.finalVideoArchive?.status === "archived" && task.finalVideoArchive.webViewLink && (
                    <DrawerAssetLink href={task.finalVideoArchive.webViewLink} label="Open permanently archived final video" />
                  )}

                  {(role === "edit" || role === "video") ? (
                    <div>
                      <p style={{ margin: "0 0 12px", fontSize: "13px", color: "#047857" }}>
                        Brand has approved this video cut. Sending it will preserve a permanent copy and deliver it to the Performance Team.
                      </p>
                      <FinalVideoForm task={task} onSubmit={onSubmitFinalVideo} />
                    </div>
                  ) : (
                    <div>
                      <p style={{ margin: "0 0 8px", fontSize: "13px", color: "#047857" }}>
                        This video cut was approved by the Brand Team. The assigned video editor will now submit the final high-quality link to send to the Performance Team.
                      </p>
                      {task.videoLink && (
                        <a href={task.videoLink} target="_blank" rel="noreferrer" style={{ fontSize: "12px", fontWeight: "600", display: "inline-flex", alignItems: "center", gap: "4px", color: "#065f46" }}>
                          Review Approved Cut <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                  )}
                </section>
              )}

              {isPerformanceView && shouldShowActions && (
                <section className="detail-section">
                  <div className="section-title">
                    <h3>Output</h3>
                    <Status state={task.state} />
                  </div>
                  <ScriptHandoffSection
                    task={task}
                    role={role}
                    viewerId={viewerId}
                    onSubmitScript={onSubmitScript}
                    onSubmitVideo={onSubmitVideo}
                    onRequestContentChanges={onRequestContentChanges}
                    onSubmitFinalVideo={onSubmitFinalVideo}
                    onRequestVideoChanges={onRequestVideoChanges}
                    onAddContent={onAddContent}
                    onGoLive={onGoLive}
                    onHold={onHold}
                    onBrandDecision={onBrandDecision}
                    onReleaseDraftBrief={onReleaseDraftBrief}
                  />
                </section>
              )}

              {/* Team input/actions (active stages only, hidden for draft Brand Briefs and stages handled above) */}
              {!isPerformanceView && shouldShowActions && task.state !== "approval_pending" && task.state !== "approved" && (
                <section className="detail-section">
                  <div className="section-title">
                    <h3>Actions</h3>
                    <Status state={task.state} />
                  </div>
                  <ScriptHandoffSection
                    task={task}
                    role={role}
                    viewerId={viewerId}
                    onSubmitScript={onSubmitScript}
                    onSubmitVideo={onSubmitVideo}
                    onRequestContentChanges={onRequestContentChanges}
                    onSubmitFinalVideo={onSubmitFinalVideo}
                    onRequestVideoChanges={onRequestVideoChanges}
                    onAddContent={onAddContent}
                    onGoLive={onGoLive}
                    onHold={onHold}
                    onBrandDecision={onBrandDecision}
                    onReleaseDraftBrief={onReleaseDraftBrief}
                  />
                </section>
              )}

              {/* 4. Assignment & Context */}
              <section className="detail-section">
                <div className="section-title">
                  <h3>Assignment & Context</h3>
                </div>
                <div className="detail-grid">
                  <div>
                    <label>Assigned Owner</label>
                    {isVideoTask
                      ? (canAssignEditor
                        ? <EditorSelect task={task} editors={editors} onChange={onAssignEditor} />
                        : <span className="inline-owner"><Avatar person={editor} small />{editor?.name || "Unassigned"}</span>)
                      : role === "content"
                        ? <OwnerSelect task={task} writers={writers} onChange={onAssign} />
                        : <span className="inline-owner"><Avatar person={writer} small />{writer?.name || "Unassigned"}</span>}
                  </div>
                  <div>
                    <label>Current Owner</label>
                    <span className="inline-owner"><Avatar person={isVideoTask ? editor : writer} small />{(isVideoTask ? editor : writer)?.name || "Unassigned"}</span>
                  </div>
                  <div>
                    <label>Priority</label>
                    <Priority value={task.priority} />
                  </div>
                  {canViewAuditTabs && (
                    <div>
                      <label>Total Pipeline Lead Time</label>
                      <span>{metrics.totalElapsedDays} Days</span>
                    </div>
                  )}
                  <div>
                    <label>Source</label>
                    <span>{sourceSheet(task)}</span>
                  </div>
                  <div>
                    <label>Platform</label>
                    <span>{task.platform || "Instagram"}</span>
                  </div>
                </div>
              </section>
            </>
          )}

          {canViewAuditTabs && tab === "timing" && (
            <section className="detail-section">
              <div className="section-title">
                <h3>Stage Execution & Turnaround (TAT)</h3>
                <span className="eyebrow">Total: {metrics.totalElapsedDays} Days</span>
              </div>
              <p className="summary" style={{ marginBottom: "16px" }}>
                Execution timestamps and turnaround times for each team handoff.
              </p>
              {(task.stageDurations || []).map((s, idx) => (
                <article className="activity-row" key={`${s.stage}-${idx}`}>
                  <span className="activity-dot" />
                  <div>
                    <strong>{s.stage.replace(/_/g, " ").toUpperCase()} · Team: {s.team}</strong>
                    <p>
                      Started: {formatDateTime(s.startedAt)}
                      {s.completedAt ? ` · Completed: ${formatDateTime(s.completedAt)}` : " · Currently active"}
                    </p>
                    <time>{s.durationHours !== null && s.durationHours !== undefined ? `Turnaround: ${s.durationHours} hrs` : "In progress"}</time>
                  </div>
                </article>
              ))}
            </section>
          )}

          {canViewAuditTabs && tab === "activity" && (
            <section className="detail-section">
              <div className="section-title"><h3>Activity History</h3></div>
              {(task.activity || []).map((item, index) => (
                <article className="activity-row" key={`${item.at}-${index}`}>
                  <span className="activity-dot" />
                  <div>
                    <strong>{item.actor}</strong>
                    <p>{item.text}</p>
                    <time>{formatDateTime(item.at)}</time>
                  </div>
                </article>
              ))}
            </section>
          )}
        </div>
      </aside>
    </>
  );
}

function ProductCombobox({
  products = [],
  value = "",
  onChange,
  onAddNewProduct,
}) {
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newProdName, setNewProdName] = useState("");
  const [newProdCat, setNewProdCat] = useState("Skin");
  const dropdownRef = useRef(null);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsOpen(false);
        setShowAddForm(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Filter products by typed query dynamically
  const filtered = useMemo(() => {
    if (!query.trim()) return products;
    const q = query.toLowerCase();
    return products.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.category && p.category.toLowerCase().includes(q))
    );
  }, [products, query]);

  const exactMatchExists = useMemo(() => {
    return products.some((p) => p.name.toLowerCase() === query.trim().toLowerCase());
  }, [products, query]);

  const handleSelect = (prod) => {
    onChange(prod.name, prod.category);
    setQuery("");
    setIsOpen(false);
    setShowAddForm(false);
  };

  const handleCreateNew = (name, cat) => {
    const trimmed = (name || query).trim();
    if (!trimmed) return;
    onAddNewProduct(trimmed, cat);
    onChange(trimmed, cat);
    setQuery("");
    setNewProdName("");
    setIsOpen(false);
    setShowAddForm(false);
  };

  return (
    <div className="product-combobox-wrap" ref={dropdownRef}>
      <div className="product-combobox-input-box">
        <Search size={14} className="combobox-icon" />
        <input
          type="text"
          value={isOpen ? query : (value || query)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => {
            setIsOpen(true);
            setQuery(value ? "" : query);
          }}
          placeholder="Search product (or type to add)..."
          required
        />
        <div className="combobox-actions">
          {value && (
            <button
              type="button"
              className="combobox-btn"
              title="Clear selection"
              onClick={() => {
                onChange("", "");
                setQuery("");
              }}
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            className="combobox-btn"
            onClick={() => setIsOpen(!isOpen)}
            aria-label="Toggle products dropdown"
          >
            <ChevronDown size={14} />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="product-combobox-dropdown">
          <div className="product-combobox-list">
            {filtered.slice(0, 40).map((prod) => (
              <button
                type="button"
                key={prod.name}
                className={`product-combobox-item ${value === prod.name ? "active" : ""}`}
                onClick={() => handleSelect(prod)}
              >
                <strong>{prod.name}</strong>
                <span className={`product-cat-pill ${(prod.category || "skin").toLowerCase()}`}>
                  {prod.category}
                </span>
              </button>
            ))}

            {!filtered.length && (
              <div className="product-empty-state">
                <span>No existing products matching &quot;{query}&quot;</span>
              </div>
            )}
          </div>

          {/* Add Product Section */}
          {!showAddForm ? (
            <div className="product-add-prompt">
              {query.trim() && !exactMatchExists ? (
                <button
                  type="button"
                  className="product-add-trigger-btn"
                  onClick={() => {
                    setNewProdName(query.trim());
                    setShowAddForm(true);
                  }}
                >
                  <Plus size={14} /> Add &quot;{query.trim()}&quot; as product
                </button>
              ) : (
                <button
                  type="button"
                  className="product-add-trigger-btn"
                  onClick={() => {
                    setNewProdName("");
                    setShowAddForm(true);
                  }}
                >
                  <Plus size={14} /> Add New Product
                </button>
              )}
            </div>
          ) : (
            <div className="product-inline-add-box">
              <h4>Add New Product to Catalog</h4>
              <div className="product-inline-row">
                <input
                  type="text"
                  className="product-inline-input"
                  placeholder="Product name..."
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  autoFocus
                />
                <select
                  className="product-inline-select"
                  value={newProdCat}
                  onChange={(e) => setNewProdCat(e.target.value)}
                  aria-label="Product Category"
                >
                  <option value="Skin">Skin</option>
                  <option value="Hair">Hair</option>
                  <option value="Nutra">Nutra</option>
                  <option value="Joyun">Joyun</option>
                  <option value="B2G2">B2G2</option>
                </select>
                <button
                  type="button"
                  className="product-inline-save-btn"
                  onClick={() => handleCreateNew(newProdName, newProdCat)}
                >
                  Add & Select
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NewBriefModal({ onClose, onSubmit }) {
  const defaultBrief = "video";
  const defaultCategory = "Nutra";

  // Dynamic products list initialized from catalog, synced with scraped Plix products & expandable by user
  const [products, setProducts] = useState(plixProductsCatalog.products || []);

  useEffect(() => {
    let active = true;
    fetch("/api/products")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.products) || data.products.length === 0) return;
        setProducts((prev) => {
          const byName = new Map();
          data.products.forEach((p) => {
            if (p?.name) byName.set(p.name.toLowerCase(), p);
          });
          prev.forEach((p) => {
            if (p?.name && !byName.has(p.name.toLowerCase())) {
              byName.set(p.name.toLowerCase(), p);
            }
          });
          return [...byName.values()];
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const [formData, setFormData] = useState({
    hookName: "",
    product: "",
    category: defaultCategory,
    contentType: (CONTENT_TYPES_BY_BRIEF[defaultBrief] || ["UGC"])[0],
    briefType: defaultBrief,
    priority: "P1",
    summary: "",
    referenceUrl: "",
  });
  const routesDirectlyToVideo = shouldRouteDirectlyToVideo(formData.contentType);

  const handleAddNewProduct = (name, category) => {
    setProducts((prev) => {
      if (prev.some((p) => p.name.toLowerCase() === name.toLowerCase())) return prev;
      return [{ name, category: category || "Skin" }, ...prev];
    });
  };

  // Dynamically vary content type options based on brief type
  const handleBriefTypeChange = (newBriefType) => {
    const allowed = CONTENT_TYPES_BY_BRIEF[newBriefType] || [];
    const nextType = allowed.includes(formData.contentType) ? formData.contentType : allowed[0];
    const briefCategoryMap = { joyun: "Joyun", b2g2: "B2G2", global: "Global" };
    setFormData((prev) => ({
      ...prev,
      briefType: newBriefType,
      contentType: nextType,
      ...(briefCategoryMap[newBriefType] ? { category: briefCategoryMap[newBriefType] } : {}),
    }));
  };

  const handleAction = (asDraft = false) => {
    if (!formData.product.trim()) {
      alert("Please select or add a Product");
      return;
    }
    onSubmit({
      ...formData,
      hookName: formData.hookName.trim(),
      title: formData.hookName.trim() || `${formData.product.trim()} — ${formData.contentType}`,
      asDraft,
      referenceUrls: formData.referenceUrl.trim() ? [formData.referenceUrl.trim()] : [],
    });
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal new-brief-modal" role="dialog" aria-modal="true">
        <header className="modal-header">
          <div>
            <span className="eyebrow">Brand Team</span>
            <h2>Create Brand Brief</h2>
          </div>
          <button type="button" className="close-button-rect" onClick={onClose} aria-label="Close dialog">
            <X size={17} />
          </button>
        </header>

        <form
          className="modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            handleAction(false);
          }}
        >
          <div className="modal-body">
            {/* Hook Name */}
            <label className="form-group full-width">
              <span>Hook Name <small>(Content Team will complete this if left blank)</small></span>
              <input
                maxLength={200}
                value={formData.hookName}
                onChange={(e) => setFormData({ ...formData, hookName: e.target.value })}
                placeholder="e.g. 3 Seconds to Clear Skin"
              />
            </label>

            {/* 2-Column Row: Brief Type & Priority */}
            <div className="form-row-2col">
              <label className="form-group">
                <span>Brief Type <b className="required">*</b></span>
                <select
                  value={formData.briefType}
                  onChange={(e) => handleBriefTypeChange(e.target.value)}
                >
                  <option value="video">Video</option>
                  <option value="ai">AI</option>
                  <option value="joyun">Joyun</option>
                  <option value="b2g2">B2G2</option>
                  <option value="global">Global</option>
                </select>
              </label>

              <label className="form-group">
                <span>Priority</span>
                <select
                  value={formData.priority}
                  onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                >
                  <option value="P0">P0</option>
                  <option value="P1">P1</option>
                  <option value="P2">P2</option>
                  <option value="R0">R0</option>
                </select>
              </label>
            </div>

            {/* Dynamic Product Search Bar with Add Product Option */}
            <div className="form-group full-width">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>Product <b className="required">*</b></span>
                <span style={{ fontSize: "11px", color: "#64748b" }}>
                  {formData.product ? `Selected: ${formData.product}` : `${products.length} products`}
                </span>
              </div>
              <ProductCombobox
                products={products}
                value={formData.product}
                onChange={(name, category) => {
                  setFormData((prev) => ({
                    ...prev,
                    product: name,
                    category: category || prev.category,
                  }));
                }}
                onAddNewProduct={handleAddNewProduct}
              />
            </div>

            {/* 2-Column Row: Category & Content Format */}
            <div className="form-row-2col">
              <label className="form-group">
                <span>Category</span>
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                >
                  <option value="Skin">Skin</option>
                  <option value="Hair">Hair</option>
                  <option value="Nutra">Nutra</option>
                  <option value="Joyun">Joyun</option>
                  <option value="B2G2">B2G2</option>
                </select>
              </label>

              <label className="form-group">
                <span>Content Format <b className="required">*</b></span>
                <select
                  value={formData.contentType}
                  onChange={(e) => setFormData({ ...formData, contentType: e.target.value })}
                >
                  {(CONTENT_TYPES_BY_BRIEF[formData.briefType] || []).map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Inspiration / Reference Link */}
            <label className="form-group full-width">
              <span>Reference Link <small>(optional)</small></span>
              <input
                type="url"
                value={formData.referenceUrl}
                onChange={(e) => setFormData({ ...formData, referenceUrl: e.target.value })}
                placeholder="https://drive.google.com/... or Instagram link"
              />
            </label>

            {/* Add Comments */}
            <label className="form-group full-width">
              <span>Add Comments</span>
              <textarea
                value={formData.summary}
                onChange={(e) => setFormData({ ...formData, summary: e.target.value })}
                placeholder="Add comments, requirements, or guidelines..."
              />
            </label>
          </div>

          <footer className="modal-footer">
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <button
                type="button"
                className="button"
                style={{ background: "#f5f7f5", borderColor: "#cfd4d0" }}
                onClick={() => handleAction(true)}
              >
                Save as Draft
              </button>
              <button type="submit" className="button primary">
                <Send size={14} />
                {routesDirectlyToVideo ? "Send to Video Team" : "Send to Content Team"}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}

function SubmitVideoModal({ tasks = [], onClose, onSubmit }) {
  const eligibleTasks = tasks.filter((t) => ["editing_queue", "editing_in_progress", "changes_requested", "performance_changes_requested"].includes(t.state));
  const [selectedTaskId, setSelectedTaskId] = useState(eligibleTasks[0]?.id || "");
  const [videoFile, setVideoFile] = useState(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [comment, setComment] = useState("");

  const selectedTask = tasks.find((t) => t.id === selectedTaskId);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "560px" }}>
        <header className="modal-head">
          <div>
            <span className="eyebrow">VIDEO TEAM SUBMISSION</span>
            <h2>Submit Video Cut</h2>
            <p>Drop your video cut to send to Brand Team for review</p>
          </div>
          <button type="button" className="close-button" onClick={onClose}><X size={18} /></button>
        </header>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!selectedTask) return;
            const payload = videoFile || videoUrl;
            if (!payload) return;
            onSubmit(selectedTask, payload, comment);
            onClose();
          }}
        >
          <div className="modal-body">
            <div className="form-grid">
              <div className="field full">
                <label>Select Video Task</label>
                {eligibleTasks.length > 0 ? (
                  <select
                    value={selectedTaskId}
                    onChange={(e) => setSelectedTaskId(e.target.value)}
                    required
                  >
                    {eligibleTasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id} — {t.title} ({t.product} · {t.priority})
                      </option>
                    ))}
                  </select>
                ) : (
                  <p style={{ fontSize: "12px", color: "#8b928e", fontStyle: "italic", margin: 0 }}>
                    No video tasks currently awaiting submission in queue or production.
                  </p>
                )}
              </div>

              {selectedTask && (
                <div className="field full" style={{ background: "#f6f8f6", padding: "10px 12px", borderRadius: "4px", fontSize: "12px", border: "1px solid #dfe3df" }}>
                  <div><strong>Product:</strong> {selectedTask.product} · <strong>Category:</strong> {selectedTask.category}</div>
                  {selectedTask.scriptLink && (
                    <div style={{ marginTop: "4px" }}>
                      <strong>Approved Script:</strong> <a href={selectedTask.scriptLink} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>Open Google Doc <ExternalLink size={12} /></a>
                    </div>
                  )}
                  {selectedTask.summary && (
                    <div style={{ marginTop: "4px", color: "#555" }}>
                      <strong>Brand Comments:</strong> {selectedTask.summary}
                    </div>
                  )}
                </div>
              )}

              <div className="field full">
                <VideoDropzone
                  file={videoFile}
                  onFileSelect={(f) => { setVideoFile(f); setVideoUrl(""); }}
                  onClearFile={() => setVideoFile(null)}
                />
              </div>

              {!videoFile && (
                <div className="field full">
                  <label>Or paste Video Cut Link</label>
                  <input
                    type="url"
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder="https://drive.google.com/file/d/... or https://..."
                  />
                </div>
              )}

              <div className="field full">
                <label>Editor Notes (Optional)</label>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Aspect ratio, duration, audio notes, or revisions..."
                />
              </div>
            </div>
          </div>

          <footer className="modal-actions" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <button type="button" className="button" onClick={onClose}>Cancel</button>
            <button type="submit" className="button primary" disabled={!selectedTask || (!videoFile && !videoUrl)}>
              <Send size={14} />Send to Brand Team
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default function UnifiedDashboard({ initialTasks = [], initialUsers = [], initialNotifications = [], sessionUser = null }) {
  const users = useMemo(() => dedupeUsers(initialUsers), [initialUsers]);
  const writers = users.filter((p) => p.role === "content");
  const editors = users.filter((p) => ["edit", "video"].includes(p.role) && !p.isTeamLead);

  // User Identity & Role Authentication strictly bound to authenticated login session
  const currentUserId = sessionUser?.id || null;
  const currentUser = users.find((p) => p.id === currentUserId) || sessionUser || users[0];
  const currentRole = currentUser?.role || "brand";
  const normalizedTeam = normalizeRole(currentRole);
  const isEditingManager = Boolean(currentUser?.isTeamLead && ["edit", "video"].includes(currentRole));

  const handleSignOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      window.location.href = "/login";
    } catch (_) {
      window.location.href = "/login";
    }
  };

  const [tasks, setTasks] = useState(initialTasks);
  const [search, setSearch] = useState("");
  const [brief, setBrief] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [priority, setPriority] = useState("all");
  const [status, setStatus] = useState("all");
  const [recentRange, setRecentRange] = useState("all");
  const [view, setView] = useState("board");
  const [activeTab, setActiveTab] = useState("workspace"); // "workspace" | "personal"
  const [selectedId, setSelectedId] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitVideoModalOpen, setSubmitVideoModalOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dismissedNudgeIds, setDismissedNudgeIds] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState(initialNotifications.length ? initialNotifications : INITIAL_NOTIFICATIONS);
  const [devicePushActive, setDevicePushActive] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (msg) => { setToast(msg); window.setTimeout(() => setToast(null), 2600); };

  // Sync device notification permission on mount
  useEffect(() => {
    setDevicePushActive(NotificationService.isDevicePermissionGranted());
  }, []);

  useEffect(() => {
    if (!currentUserId || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(`plixops_dismissed_nudges_${currentUserId}`);
      if (raw) setDismissedNudgeIds(JSON.parse(raw));
    } catch (_) {}
  }, [currentUserId]);

  const dismissAssignmentNudge = (nudgeId) => {
    setDismissedNudgeIds((prev) => {
      const next = prev.includes(nudgeId) ? prev : [...prev, nudgeId];
      if (currentUserId && typeof window !== "undefined") {
        try {
          window.localStorage.setItem(`plixops_dismissed_nudges_${currentUserId}`, JSON.stringify(next));
        } catch (_) {}
      }
      return next;
    });
  };

  const assignmentNudges = useMemo(() => {
    if (!currentUserId) return [];
    const list = [];
    if (currentRole === "content") {
      tasks.forEach((task) => {
        const nudge = task.writerAssignmentNudge;
        if (
          nudge &&
          nudge.targetUserId === currentUserId &&
          (task.scriptOwnerId === currentUserId || task.contentOwnerId === currentUserId) &&
          !dismissedNudgeIds.includes(nudge.id)
        ) {
          list.push(nudge);
        }
      });
    } else if (["edit", "video"].includes(currentRole)) {
      tasks.forEach((task) => {
        const nudge = task.editorAssignmentNudge;
        if (
          nudge &&
          nudge.targetUserId === currentUserId &&
          task.editorId === currentUserId &&
          !dismissedNudgeIds.includes(nudge.id)
        ) {
          list.push(nudge);
        }
      });
    }
    return list.sort((a, b) => new Date(b.assignedAt || 0) - new Date(a.assignedAt || 0));
  }, [tasks, currentRole, currentUserId, dismissedNudgeIds]);

  useEffect(() => {
    let active = true;
    const syncNotifications = async () => {
      try {
        const res = await fetch("/api/notifications", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (active && Array.isArray(data.notifications)) {
          setNotifications(data.notifications);
        }
      } catch (_) {}
    };
    const intervalId = setInterval(syncNotifications, 15000);
    window.addEventListener("focus", syncNotifications);
    return () => {
      active = false;
      clearInterval(intervalId);
      window.removeEventListener("focus", syncNotifications);
    };
  }, []);

  // Calendar and dispatch planning is restricted to administrators and Video Team leads.
  useEffect(() => {
    if (activeTab === "personal" && currentRole !== "administrator" && !isEditingManager) {
      setActiveTab("workspace");
    }
    if (activeTab === "integrations" && currentRole !== "administrator") {
      setActiveTab("workspace");
    }
  }, [activeTab, currentRole, isEditingManager]);

  useEffect(() => {
    if (currentRole !== "administrator") return;
    const params = new URLSearchParams(window.location.search);
    if (params.has("googleDrive")) {
      setActiveTab("integrations");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [currentRole]);

  // Real-Time EventSource: Sync tasks & pipeline updates across all open team dashboards
  useEffect(() => {
    let eventSource;
    try {
      eventSource = new EventSource("/api/events");
      eventSource.onmessage = async () => {
        try {
          const res = await fetch("/api/tasks?team=administrator");
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.tasks)) {
              setTasks(data.tasks);
            }
          }
        } catch (_) {}
      };
    } catch (_) {}
    return () => {
      if (eventSource) eventSource.close();
    };
  }, []);

  const handleToggleDevicePush = async () => {
    const res = await NotificationService.requestDevicePermission();
    if (res.granted) {
      setDevicePushActive(true);
      showToast("Device notifications active on this system!");
      NotificationService.sendDeviceAlert("Device Alerts Enabled", `You will receive OS alerts when tasks flow to ${roleLabel(currentRole)}.`);
    } else if (!res.supported) {
      showToast("Web Notifications not supported in this browser");
    } else {
      setDevicePushActive(false);
      showToast("Device notification permission denied in browser");
    }
  };

  // Dedicated NotificationService Dispatcher (In-App, Device OS Alert, SMS, and Gmail API Email)
  const dispatchWorkflowHandoffNotification = async ({
    targetTeam,
    eventType,
    title,
    message,
    task,
    recipientUser,
    recipientUsers,
    customNote,
  }) => {
    const notifId = `notif-${Date.now()}`;
    const now = new Date().toISOString();
    const recipients = recipientUsers?.length ? recipientUsers : [recipientUser].filter(Boolean);
    const primaryRecipient = recipients[0];
    const phone = primaryRecipient?.phone || currentUser?.phone || PRIMARY_NOTIFICATION_PHONE;
    const recipientName = recipients.length > 1 ? roleLabel(targetTeam) : (primaryRecipient?.name || roleLabel(targetTeam));
    const recipientEmail = primaryRecipient?.email || `${(primaryRecipient?.name || targetTeam).toLowerCase().replace(/[^a-z0-9]/g, "")}@plixlife.com`;

    // 1. Record In-App notification
    const newNotif = {
      id: notifId,
      taskId: task.id,
      targetTeam,
      type: eventType,
      title,
      message,
      actorName: currentUser?.name || "Team Member",
      recipientName,
      recipientPhone: phone,
      recipientEmail,
      createdAt: now,
      read: false,
      channels: ["in_app", "device", "sms", "email"],
      smsStatus: "delivered",
      emailStatus: "dispatched",
    };
    setNotifications((prev) => [newNotif, ...prev]);
    void fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newNotif),
    }).catch(() => {});

    // 2. Trigger native OS / Device notification banner
    NotificationService.sendDeviceAlert(title, message, task.id);

    // 3. Dispatch SMS alert through system
    await Promise.all((recipients.length ? recipients : [null]).map(async (recipient) => {
      try {
        await NotificationService.dispatchSms({
          phone: recipient?.phone || phone,
          recipientName: recipient?.name || recipientName,
          action: eventType,
          task,
          actorName: currentUser?.name || "Team Member",
        });
      } catch (_) {}
    }));

    // 4. Dispatch Gmail API email notification with PlixOps logo PNG
    await Promise.all((recipients.length ? recipients : [null]).map(async (recipient) => {
      try {
        await NotificationService.dispatchEmail({
          to: recipient?.email || recipientEmail,
          recipientName: recipient?.name || recipientName,
          action: eventType,
          task,
          actorName: currentUser?.name || "Team Member",
          customNote,
        });
      } catch (_) {}
    }));
  };

  // Filter notifications relevant to this authenticated role
  const teamNotifications = useMemo(() => {
    if (currentRole === "administrator") return notifications;
    return notifications.filter((n) => n.targetTeam === normalizedTeam || n.targetTeam === currentRole);
  }, [notifications, normalizedTeam, currentRole]);

  const unreadCount = teamNotifications.filter((n) => !n.read).length;

  const markAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    void fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAllRead: true }),
    }).catch(() => {});
    showToast("All notifications marked as read");
  };

  // STRICT RBAC ABSTRACTION: Tasks for this role ONLY
  // A brand person will not have entire view of system; they only see activity assigned to them to act on and proceed.
  const roleTasks = useMemo(() => {
    if (currentRole === "administrator") return tasks;
    const allowed = TEAM_VISIBLE_STATES[normalizedTeam] || [];
    const teamTasks = tasks.filter((t) => allowed.includes(t.state));

    if (currentRole === "brand") {
      const isReviewer = isBrandReviewer(currentUser);
      return teamTasks.filter((task) => {
        const isAssignedApprover = isCategoryApprover(task.category, currentUser);
        const isBrandOwner = task.brandOwnerId === currentUserId;
        const isCreator = task.creatorId === currentUserId;

        if (!isReviewer) {
          return isBrandOwner || isCreator || isAssignedApprover;
        }

        if (task.state === "approval_pending") return true;
        const isUnassignedBrand = !task.brandOwnerId && (!categoryHasApprovers(task.category) || isBrandReviewLead(currentUser));
        return isAssignedApprover || isBrandOwner || isCreator || isUnassignedBrand;
      });
    }

    if (currentRole === "content") {
      return teamTasks.filter((task) => {
        const isUnassignedContent = !task.scriptOwnerId && !task.contentOwnerId;
        return isUnassignedContent || task.scriptOwnerId === currentUserId || task.contentOwnerId === currentUserId;
      });
    }

    if (["edit", "video"].includes(currentRole)) {
      // Editing managers see everyone's Working tasks; normal editors only see unassigned queue items and their own assigned work.
      if (isEditingManager) return teamTasks;
      return teamTasks.filter((task) => !task.editorId || task.editorId === currentUserId);
    }

    return teamTasks;
  }, [tasks, normalizedTeam, currentRole, currentUserId, currentUser?.isTeamLead]);

  const availableCategories = useMemo(() => {
    const preferredOrder = ["Skin", "Hair", "Nutra", "Joyun", "B2G2", "Global"];
    const visibleCategories = [...new Set([
      ...preferredOrder,
      ...roleTasks.map((task) => task.category || "Uncategorized"),
    ])];
    return visibleCategories.sort((left, right) => {
      const leftIndex = preferredOrder.indexOf(left);
      const rightIndex = preferredOrder.indexOf(right);
      if (leftIndex === -1 && rightIndex === -1) return left.localeCompare(right);
      if (leftIndex === -1) return 1;
      if (rightIndex === -1) return -1;
      return leftIndex - rightIndex;
    });
  }, [roleTasks]);

  // Toolbar Filter
  const filtered = useMemo(() => {
    const matchingTasks = roleTasks.filter((task) => {
      const haystack = [task.id, task.title, task.hookName, task.product, task.category, task.contentType].join(" ").toLowerCase();

      const matchesStatus = status === "all" || (
        status === "needs_assignment" ? (task.state === "editing_queue" && !task.editorId) :
        status === "assigned_queue" ? (task.state === "editing_queue" && Boolean(task.editorId)) :
        status === "editing_queue" ? (task.state === "editing_queue" && !task.editorId) :
        status === "editing_in_progress" ? (task.state === "editing_in_progress" || (task.state === "editing_queue" && Boolean(task.editorId))) :
        status === "approval_pending" ? (task.state === "approval_pending" || task.state === "approved") :
        status === "changes_requested" ? (["changes_requested", "performance_changes_requested"].includes(task.state)) :
        status === "publishing_failed" ? (["publishing_failed", "performance_changes_requested"].includes(task.state)) :
        task.state === status
      );

      return (
        (brief === "all" || briefType(task) === brief) &&
        (categoryFilter === "all" || (task.category || "Uncategorized") === categoryFilter) &&
        (priority === "all" || task.priority === priority) &&
        matchesStatus &&
        (!search || haystack.includes(search.toLowerCase()))
      );
    });
    if (recentRange === "all") return matchingTasks;
    const now = Date.now();
    const rangeMilliseconds = Number(recentRange) * 24 * 60 * 60 * 1000;
    return matchingTasks
      .filter((task) => {
        const age = now - taskRecentTimestamp(task);
        return age >= 0 && age <= rangeMilliseconds;
      })
      .sort((left, right) => taskRecentTimestamp(right) - taskRecentTimestamp(left));
  }, [roleTasks, search, brief, categoryFilter, priority, status, recentRange]);

  const selected = tasks.find((t) => t.id === selectedId);
  const columns = isEditingManager ? ROLE_COLUMNS.video_manager : (ROLE_COLUMNS[currentRole] || ROLE_COLUMNS.content);
  const isBrandTeam = currentRole === "brand";

  // Actions
  const assignWriter = async (taskId, writerId) => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scriptOwnerId: writerId, contentOwnerId: writerId }),
      });
      if (!res.ok) throw new Error("Server assignment failed");
      const data = await res.json();
      const updated = data.task;
      setTasks((items) => items.map((t) => (t.id === taskId ? updated : t)));
      showToast("Owner assignment updated");
    } catch (_) {
      // Optimistic fallback
      setTasks((items) =>
        items.map((t) =>
          t.id === taskId
            ? { ...t, scriptOwnerId: writerId, contentOwnerId: writerId, updatedAt: new Date().toISOString() }
            : t
        )
      );
      showToast("Owner assignment updated");
    }
  };

  const assignEditor = async (taskId, editorId) => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ editorId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Editor assignment failed");
      setTasks((items) => items.map((task) => (task.id === taskId ? data.task : task)));
      showToast(editorId ? "Editor assigned — all manager dashboards updated" : "Returned to unassigned queue");
    } catch (error) {
      showToast(error.message || "Failed to assign editor");
    }
  };

  const handleCreateBrief = async (payload) => {
    const asDraft = Boolean(payload.asDraft);
    const routing = resolveCategoryRouting(payload.category, users);

    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          asDraft,
          brandOwnerId: currentUser?.id,
          creatorId: currentUser?.id,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create brief");
      const newTask = data.task;
      setTasks((items) => [newTask, ...items.filter((t) => t.id !== newTask.id)]);
      setModalOpen(false);

      if (asDraft) {
        showToast("Brief saved to Brand Brief Draft folder");
      } else {
        const sentDirectlyToVideo = newTask.state === "editing_queue";
        showToast(sentDirectlyToVideo ? "New brief sent directly to Video queue" : "New brief released to Content queue");
        const assignedWriter = routing.writerId ? users.find((u) => u.id === routing.writerId) : null;
        const recipients = sentDirectlyToVideo
          ? users.filter((user) => ["edit", "video"].includes(user.role))
          : (assignedWriter ? [assignedWriter] : users.filter((u) => u.role === "content"));
        dispatchWorkflowHandoffNotification({
          targetTeam: sentDirectlyToVideo ? "video" : "content",
          eventType: sentDirectlyToVideo ? NOTIFICATION_EVENTS.BRIEF_SENT_TO_VIDEO : NOTIFICATION_EVENTS.BRIEF_RELEASED,
          title: sentDirectlyToVideo ? "Brand Brief Sent to Video" : "Brand Brief Released",
          message: sentDirectlyToVideo
            ? `${payload.contentType} brief "${newTask.title}" (${newTask.id}) skipped Content scripting and entered the Video queue.`
            : `Brief "${newTask.title}" (${newTask.id}) released. Hook: "${payload.hookName}". Assigned to Content queue.`,
          task: newTask,
          recipientUsers: recipients,
        });
      }
    } catch (err) {
      showToast(err.message || "Failed to save brief");
    }
  };

  const handleReleaseDraftBrief = async (task) => {
    const routing = resolveCategoryRouting(task.category, users);
    try {
      const res = await fetch(`/api/tasks/${task.id}/release`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to release brief");
      const updated = data.task;
      setTasks((items) => items.map((t) => (t.id === task.id ? updated : t)));
      setSelectedId(null);
      const sentDirectlyToVideo = updated.state === "editing_queue";
      showToast(sentDirectlyToVideo
        ? `Brief ${task.id} sent directly to Video queue`
        : `Brief ${task.id} released to Content queue`);

      const recipients = sentDirectlyToVideo
        ? users.filter((user) => ["edit", "video"].includes(user.role))
        : [users.find((u) => u.id === (updated.scriptOwnerId || routing.writerId)) || users.find((u) => u.role === "content")].filter(Boolean);
      dispatchWorkflowHandoffNotification({
        targetTeam: sentDirectlyToVideo ? "video" : "content",
        eventType: sentDirectlyToVideo ? NOTIFICATION_EVENTS.BRIEF_SENT_TO_VIDEO : NOTIFICATION_EVENTS.BRIEF_RELEASED,
        title: sentDirectlyToVideo ? "Brand Brief Sent to Video" : "Brand Brief Released",
        message: sentDirectlyToVideo
          ? `${task.contentType} brief "${task.title}" (${task.id}) skipped Content scripting and entered the Video queue.`
          : `Brief "${task.title}" (${task.id}) released from draft. Hook: "${task.hookName || "Not set"}". Assigned to Content queue.`,
        task: updated,
        recipientUsers: recipients,
      });
    } catch (err) {
      showToast(err.message || "Failed to release draft brief");
    }
  };

  const handleSubmitScript = async (task, link, comments, hookName) => {
    try {
      const res = await fetch(`/api/tasks/${task.id}/script`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hookName, scriptUrl: link, comment: comments }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to submit script");
      const updated = data.task;
      setTasks((items) => items.map((t) => (t.id === task.id ? updated : t)));
      setSelectedId(null);
      const sentToVideo = data.destinationTeam === "video";
      showToast(sentToVideo ? "Script and comments sent to Video Team" : "Script sent to Brand Team for approval");

      const targetTeam = sentToVideo ? "video" : "brand";
      const recipients = sentToVideo
        ? users.filter((user) => ["edit", "video"].includes(user.role))
        : users.filter((user) => user.role === "brand");
      dispatchWorkflowHandoffNotification({
        targetTeam,
        eventType: NOTIFICATION_EVENTS.SCRIPT_SUBMITTED,
        title: sentToVideo ? "Similar Video Ready for Production" : "Script Ready for Approval",
        message: sentToVideo
          ? `Source script and Performance Team comments for "${task.title}" (${task.id}) were sent to the Video Team by ${currentUser?.name}.`
          : `Content script for "${task.title}" (${task.id}) submitted by ${currentUser?.name}. Brand approval required.`,
        task: updated,
        recipientUsers: recipients,
        customNote: comments,
      });
    } catch (err) {
      showToast(err.message || "Failed to submit script");
    }
  };

  const handleSubmitVideo = async (task, videoPayload, comments) => {
    try {
      let res;
      if (typeof window !== "undefined" && videoPayload instanceof File) {
        // 1. Get a short-lived upload URL, 2. upload straight to R2, 3. submit the cut.
        const fileType = videoPayload.type || "video/mp4";
        const target = await fetch(`/api/tasks/${task.id}/video/upload-url`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: fileType, size: videoPayload.size }),
        });
        const upload = await target.json();
        if (!target.ok) throw new Error(upload.error || "Could not start the video upload");

        showToast("Uploading video…");
        const put = await fetch(upload.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": upload.contentType || fileType },
          body: videoPayload,
        });
        if (!put.ok) throw new Error(`Video upload failed (${put.status}). Please try again.`);

        res = await fetch(`/api/tasks/${task.id}/video`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            videoKey: upload.key,
            videoName: videoPayload.name,
            videoType: fileType,
            comment: comments || "",
            aspectRatio: "9:16",
          }),
        });
      } else {
        res = await fetch(`/api/tasks/${task.id}/video`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ videoUrl: videoPayload, aspectRatio: "9:16", version: 1, comment: comments }),
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to submit video cut");
      const updated = data.task;
      setTasks((items) => items.map((t) => (t.id === task.id ? updated : t)));
      setSelectedId(null);
      showToast("Video cut sent to Brand Team for review");

      const brandTeam = users.filter((u) => u.role === "brand");
      dispatchWorkflowHandoffNotification({
        targetTeam: "brand",
        eventType: NOTIFICATION_EVENTS.VIDEO_SUBMITTED,
        title: "Video Cut Awaiting Review",
        message: `Video cut for "${task.title}" (${task.id}) submitted by ${currentUser?.name}. Brand review required.`,
        task: updated,
        recipientUsers: brandTeam,
      });
    } catch (err) {
      showToast(err.message || "Failed to submit video");
    }
  };

  const handleRequestContentChanges = async (task, comment) => {
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/content-changes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comment }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to request Content changes");

      const updated = data.task;
      setTasks((items) => items.map((item) => (item.id === task.id ? updated : item)));
      setSelectedId(null);
      showToast("Task returned to Content Team for script changes");

      const contentOwner = users.find((user) =>
        user.id === (updated.scriptOwnerId || updated.contentOwnerId)
      ) || users.find((user) => user.role === "content");
      dispatchWorkflowHandoffNotification({
        targetTeam: "content",
        eventType: NOTIFICATION_EVENTS.CONTENT_REWORK_REQUESTED,
        title: "Video Team Requested Script Changes",
        message: `${currentUser?.name} returned "${task.title}" (${task.id}) to Content for revisions: ${comment}`,
        task: updated,
        recipientUser: contentOwner,
        customNote: comment,
      });
    } catch (error) {
      showToast(error.message || "Failed to request Content changes");
    }
  };

  const handleSubmitFinalVideo = async (task, finalVideoUrl) => {
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/final-video`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ finalVideoUrl }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not send the final video link.");
      const updated = data.task;
      setTasks((items) => items.map((item) => (item.id === task.id ? updated : item)));
      setSelectedId(null);
      showToast("High-quality video delivered to Performance Team!");
      dispatchWorkflowHandoffNotification({
        targetTeam: "performance",
        eventType: NOTIFICATION_EVENTS.VIDEO_READY,
        title: "High-quality video ready",
        message: `The approved high-quality video for "${task.title}" (${task.id}) is ready. Open the brief for its Google Drive link.`,
        task: updated,
        recipientUser: users.find((user) => user.role === "performance"),
      });
    } catch (err) {
      showToast(err.message || "Failed to submit final video");
      throw err;
    }
  };

  const handleRequestVideoChanges = async (task, comment, target = "edit") => {
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/performance-changes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comment, target }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to request changes");

      const updated = data.task;
      setTasks((items) => items.map((item) => (item.id === task.id ? updated : item)));
      setSelectedId(null);

      if (target === "content") {
        const contentOwner = users.find((user) =>
          user.id === (updated.scriptOwnerId || updated.contentOwnerId)
        ) || users.find((user) => user.role === "content");
        showToast(`Content changes requested — sent to ${contentOwner?.name || "Content Team"}`);
        dispatchWorkflowHandoffNotification({
          targetTeam: "content",
          eventType: NOTIFICATION_EVENTS.CONTENT_REWORK_REQUESTED,
          title: "Performance Requested Content Changes",
          message: `${currentUser?.name} requested content changes for "${task.title}" (${task.id}): ${comment}`,
          task: updated,
          recipientUser: contentOwner,
          customNote: comment,
        });
      } else {
        const assignedEditor = users.find((user) =>
          user.id === (updated.editorId || updated.videoSubmittedById || updated.finalVideoSubmittedById)
        );
        const videoTeam = users.filter((user) => ["edit", "video"].includes(user.role));
        showToast(`Video redo requested — sent to ${assignedEditor?.name || "Video Team"}`);
        dispatchWorkflowHandoffNotification({
          targetTeam: "video",
          eventType: NOTIFICATION_EVENTS.PERFORMANCE_VIDEO_REWORK,
          title: "Performance Requested Video Changes",
          message: `${currentUser?.name} requested a video redo for "${task.title}" (${task.id}): ${comment}`,
          task: updated,
          recipientUser: assignedEditor || undefined,
          recipientUsers: assignedEditor ? undefined : videoTeam,
          customNote: comment,
        });
      }
    } catch (error) {
      showToast(error.message || "Failed to request changes");
    }
  };

  const handleAddContent = async (task, additionalComments) => {
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/add-content`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ additionalComments }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to request more content");

      setTasks((items) => [
        data.task,
        ...items
          .filter((item) => item.id !== data.task.id)
          .map((item) => (item.id === task.id ? data.sourceTask : item)),
      ]);
      setSelectedId(null);
      showToast(`More content requested — ${data.task.id} sent to Content Team`);

      const contentOwner = data.assignedWriter || users.find((user) =>
        user.id === (data.task.scriptOwnerId || data.task.contentOwnerId)
      ) || users.find((user) => user.role === "content");
      dispatchWorkflowHandoffNotification({
        targetTeam: "content",
        eventType: NOTIFICATION_EVENTS.MORE_CONTENT_REQUESTED,
        title: "More Similar Content Requested",
        message: `${currentUser?.name} requested more content based on live campaign "${task.title}" (${task.id}): ${additionalComments}`,
        task: data.task,
        recipientUser: contentOwner,
        customNote: additionalComments,
      });
      return true;
    } catch (error) {
      showToast(error.message || "Failed to request more content");
      return false;
    }
  };

  const handleGoLive = async (task) => {
    try {
      const res = await fetch(`/api/tasks/${task.id}/live`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to record go-live");
      const updated = data.task;
      setTasks((items) => items.map((t) => (t.id === task.id ? updated : t)));
      setSelectedId(null);
      showToast("Campaign is now LIVE in market!");

      const brandLead = users.find((u) => u.role === "brand");
      dispatchWorkflowHandoffNotification({
        targetTeam: "brand",
        eventType: NOTIFICATION_EVENTS.CAMPAIGN_LIVE,
        title: "Campaign is LIVE",
        message: `"${task.title}" (${task.id}) ad is active in market! Launched by ${currentUser?.name}.`,
        task: updated,
        recipientUser: brandLead,
      });
    } catch (err) {
      showToast(err.message || "Failed to push live");
    }
  };

  const handleHold = async (task) => {
    try {
      const res = await fetch(`/api/tasks/${task.id}/hold`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to move task to On Hold");
      setTasks((items) => items.map((item) => (item.id === task.id ? data.task : item)));
      setSelectedId(null);
      showToast("Task moved to On Hold");
    } catch (err) {
      showToast(err.message || "Failed to move task to On Hold");
    }
  };

  const handleBrandDecision = async (taskId, decision, type, comment) => {
    try {
      const res = await fetch(`/api/approvals/${taskId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, type, comment }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to record decision");
      const updated = data.task;
      setTasks((items) => items.map((t) => (t.id === taskId ? updated : t)));
      setSelectedId(null);
      showToast(decision === "approved"
        ? (type === "script" ? "Script approved! Sent to Video Team." : "Video approved! Shared back to Video Team.")
        : "Changes requested.");

      const current = tasks.find((t) => t.id === taskId) || updated;
      if (decision === "approved") {
        if (type === "script") {
          const editor = users.find((u) => u.id === updated.editorId) || users.find((u) => u.role === "video" || u.role === "edit");
          dispatchWorkflowHandoffNotification({
            targetTeam: "video",
            eventType: NOTIFICATION_EVENTS.SCRIPT_APPROVED,
            title: "Script Approved — Video Production",
            message: `Script approved for "${current.title}" (${current.id}) by ${currentUser?.name}. Video cutting can begin.`,
            task: updated,
            recipientUser: editor,
          });
        } else {
          const editor = users.find((u) => u.id === updated.editorId) || users.find((u) => u.role === "video" || u.role === "edit");
          dispatchWorkflowHandoffNotification({
            targetTeam: "video",
            eventType: NOTIFICATION_EVENTS.VIDEO_APPROVED,
            title: "Video Approved by Brand",
            message: `Video cut for "${current.title}" (${current.id}) was approved by ${currentUser?.name} and shared back to Video Team.`,
            task: updated,
            recipientUser: editor,
          });
        }
      } else {
        const reworkTeam = type === "script" ? "content" : "video";
        const recipient = type === "script"
          ? users.find((u) => u.id === current.scriptOwnerId) || users.find((u) => u.role === "content")
          : users.find((u) => u.id === current.editorId) || users.find((u) => u.role === "video" || u.role === "edit");

        dispatchWorkflowHandoffNotification({
          targetTeam: reworkTeam,
          eventType: type === "script" ? NOTIFICATION_EVENTS.SCRIPT_REWORK : NOTIFICATION_EVENTS.VIDEO_REWORK,
          title: type === "script" ? "Script Revisions Requested" : "Video Changes Requested",
          message: `Brand requested changes on "${current.title}": ${comment}`,
          task: updated,
          recipientUser: recipient,
          customNote: comment,
        });
      }
    } catch (err) {
      showToast(err.message || "Failed to record decision");
    }
  };

  return (
    <div className="app-shell">
      {mobileMenuOpen && (
        <button
          type="button"
          className="mobile-sidebar-backdrop"
          aria-label="Close navigation menu"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar: ONLY SHOWS THIS USER'S ROLE-AUTHORIZED WORKSPACE */}
      {/* Other teams' dashboards are NOT visible in this navigation! */}
      <aside className={mobileMenuOpen ? "sidebar mobile-open" : "sidebar"}>
        <div className="brand">
          <div className="brand-mark-logo">
            <img src="/plix-ops-logo.png" alt="Plix Ops" />
          </div>
          <button
            type="button"
            className="mobile-sidebar-close"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
        </div>

        <div className="workspace">
          <label>Workspace</label>
          <button>
            <span>
              <strong>Plix Ops</strong>
              <small>{roleLabel(currentRole)}</small>
            </span>
            <ChevronDown size={15} />
          </button>
        </div>

        <nav>
          <label>Workspaces</label>
          {currentRole === "brand" && (
            <button className={activeTab === "workspace" ? "active" : ""} onClick={() => { setActiveTab("workspace"); setMobileMenuOpen(false); }}>
              <Sparkles size={20} />
              <span>Brand Team</span>
            </button>
          )}
          {currentRole === "content" && (
            <button className={activeTab === "workspace" ? "active" : ""} onClick={() => { setActiveTab("workspace"); setMobileMenuOpen(false); }}>
              <FileText size={20} />
              <span>Content Team</span>
            </button>
          )}
          {(currentRole === "edit" || currentRole === "video") && (
            <button className={activeTab === "workspace" ? "active" : ""} onClick={() => { setActiveTab("workspace"); setMobileMenuOpen(false); }}>
              <Video size={20} />
              <span>Video Team</span>
            </button>
          )}
          {currentRole === "performance" && (
            <button className={activeTab === "workspace" ? "active" : ""} onClick={() => { setActiveTab("workspace"); setMobileMenuOpen(false); }}>
              <Rocket size={20} />
              <span>Performance Team</span>
            </button>
          )}
          {currentRole === "administrator" && (
            <>
              <button className={activeTab === "workspace" ? "active" : ""} onClick={() => { setActiveTab("workspace"); setMobileMenuOpen(false); }}>
                <LayoutDashboard size={20} />
                <span>All Operations</span>
              </button>
              <label style={{ marginTop: "16px" }}>Integrations</label>
              <button className={activeTab === "integrations" ? "active" : ""} onClick={() => { setActiveTab("integrations"); setMobileMenuOpen(false); }}>
                <UploadCloud size={20} />
                <span>Google Drive</span>
              </button>
            </>
          )}

          {(currentRole === "administrator" || isEditingManager) && (
            <>
              <label style={{ marginTop: "16px" }}>Analytics & Planning</label>
              <button className={activeTab === "personal" ? "active" : ""} onClick={() => { setActiveTab("personal"); setMobileMenuOpen(false); }}>
                <CalendarIcon size={20} />
                <span>Team Calendar & Dispatch</span>
              </button>
            </>
          )}
        </nav>

        {(currentRole === "content" || ["edit", "video"].includes(currentRole)) && assignmentNudges.length > 0 && (
          <div className="sidebar-nudge-board" aria-label="Assigned task reminders">
            <div className="sidebar-nudge-head">
              <span>Assigned to You</span>
              <b>{assignmentNudges.length}</b>
            </div>
            <div className="sidebar-nudge-list">
              {assignmentNudges.map((nudge) => (
                <div key={nudge.id} className="sidebar-nudge-item">
                  <button
                    type="button"
                    className="sidebar-nudge-open"
                    onClick={() => {
                      setSelectedId(nudge.taskId);
                      setMobileMenuOpen(false);
                      dismissAssignmentNudge(nudge.id);
                    }}
                  >
                    <strong>{nudge.hookName || nudge.taskId}</strong>
                    <small>{nudge.taskId} · Assigned by {nudge.assignedBy || "Lead"}</small>
                  </button>
                  <button
                    type="button"
                    className="sidebar-nudge-dismiss"
                    aria-label="Dismiss reminder"
                    onClick={() => dismissAssignmentNudge(nudge.id)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="sidebar-foot">
          <i />Active: {currentUser?.name}
          <span>{roleLabel(currentRole)}</span>
        </div>
      </aside>

      {/* Main Shell */}
      <div className="main-shell">
        <header className="topbar">
          <button
            type="button"
            className="mobile-menu"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            <Menu />
          </button>
          <label className="global-search">
            <Search size={20} />
            <input
              id="global-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks, campaigns, hooks..."
            />
            <kbd>⌘ K</kbd>
          </label>

          <div className="top-actions">
            <button><CircleHelp /></button>
            <button
              className="notification-trigger"
              onClick={() => setNotificationsOpen(!notificationsOpen)}
              title="Notifications & Device Alerts"
            >
              <Bell size={18} />
              {unreadCount > 0 && <span className="notification-badge-count">{unreadCount}</span>}
            </button>

            {/* Authenticated Account Profile */}
            <button className="user-button" onClick={() => setUserMenuOpen(!userMenuOpen)}>
              <Avatar person={currentUser} />
              <span>
                <strong>{currentUser?.name || "Team Member"}</strong>
                <small>{roleLabel(currentRole)}</small>
              </span>
              <ChevronDown size={15} />
            </button>
          </div>

          {/* User Account & Session Menu (Strictly locked to authenticated account) */}
          {userMenuOpen && (
            <div className="user-menu">
              <header>
                <span>Authenticated Account</span>
                <button onClick={() => setUserMenuOpen(false)}><X size={15} /></button>
              </header>

              <div style={{ padding: "10px 4px 6px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
                  <Avatar person={currentUser} />
                  <div>
                    <strong style={{ fontSize: "14px", display: "block" }}>{currentUser?.name}</strong>
                    <small style={{ color: "#747a76" }}>{currentUser?.email || `${roleLabel(currentRole)} Member`}</small>
                  </div>
                </div>
                <div className="status" style={{ fontSize: "10px", padding: "3px 8px" }}>
                  Role: {roleLabel(currentRole)}
                </div>
              </div>

              <div style={{ borderTop: "1px solid #edf0ed", marginTop: "10px", paddingTop: "10px", display: "grid", gap: "8px" }}>
                <a
                  href="/profile"
                  className="button"
                  style={{ width: "100%", justifyContent: "center", textDecoration: "none" }}
                >
                  <User size={15} />
                  Profile & Reset Password
                </a>
                <button
                  className="button danger"
                  style={{ width: "100%", justifyContent: "center" }}
                  onClick={handleSignOut}
                >
                  <LogOut size={15} />
                  Sign Out
                </button>
              </div>
            </div>
          )}

          {/* In-App Notification Center & Device Alerts */}
          {notificationsOpen && (
            <div className="notifications-panel">
              <header className="notifications-header">
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <strong>Notifications</strong>
                  {unreadCount > 0 && <span className="unread-counter">{unreadCount} new</span>}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  {unreadCount > 0 && (
                    <button className="button-text" onClick={markAllNotificationsRead}>
                      Mark all read
                    </button>
                  )}
                  <button className="icon-btn-sm" onClick={() => setNotificationsOpen(false)}>
                    <X size={15} />
                  </button>
                </div>
              </header>

              {/* Notifications List */}
              <div className="notifications-list">
                {teamNotifications.length === 0 ? (
                  <div className="notifications-empty">
                    <CheckCheck size={26} />
                    <strong>All caught up!</strong>
                    <span>No pending task alerts for {roleLabel(currentRole)}</span>
                  </div>
                ) : (
                  teamNotifications.map((n) => (
                    <article
                      key={n.id}
                      className={`notification-item ${n.read ? "read" : "unread"}`}
                      onClick={() => {
                        setSelectedId(n.taskId);
                        setNotifications((prev) => prev.map((item) => item.id === n.id ? { ...item, read: true } : item));
                        void fetch("/api/notifications", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ id: n.id }),
                        }).catch(() => {});
                        setNotificationsOpen(false);
                      }}
                    >
                      <span className={`notification-dot ${n.read ? "read" : "active"}`} />
                      <div className="notification-item-content">
                        <div className="notification-item-header">
                          <strong>{n.title}</strong>
                          <time>{formatDateTime(n.createdAt)}</time>
                        </div>
                        <p>{String(n.message || "").replace(/\s*\(PLX-[^)]+\)/gi, "")}</p>
                      </div>
                    </article>
                  ))
                )}
              </div>
            </div>
          )}
        </header>

        <main>
          {activeTab === "integrations" && currentRole === "administrator" ? (
            <GoogleDriveIntegration />
          ) : activeTab === "personal" ? (
            <PersonalSpace
              tasks={tasks}
              users={users}
              currentUser={currentUser}
              isManager={isEditingManager || currentRole === "administrator"}
              onOpenTask={(task) => setSelectedId(task.id)}
            />
          ) : (
            <>
          <div className="page-head">
            <div>
              <span className="eyebrow">{roleLabel(currentRole).toUpperCase()} DESK</span>
              <h1>
                {currentRole === "brand" ? "Brand Workspace" :
                 currentRole === "content" ? "Content Scripts" :
                 currentRole === "edit" || currentRole === "video" ? "Video Production" :
                 currentRole === "performance" ? "Performance Go-Live" :
                 "Operations Overview"}
              </h1>
            </div>

            {/* Only Brand and Admin have the permission to create new briefs */}
            {(currentRole === "brand" || currentRole === "administrator") && (
              <button className="button primary new-brief" onClick={() => setModalOpen(true)}>
                <Plus size={16} />New brief
              </button>
            )}

            {/* Video team quick submission matching PlixSheetAutomation */}
            {(currentRole === "video" || currentRole === "edit" || currentRole === "video_manager") && (
              <button className="button primary new-brief" onClick={() => setSubmitVideoModalOpen(true)}>
                <Video size={16} />Submit Video
              </button>
            )}
          </div>

          {/* Toolbar */}
          <section className="toolbar panel">
            <div className="queue-tabs">
              <button className={brief === "all" ? "active" : ""} onClick={() => setBrief("all")}>All</button>
              <button className={brief === "video" ? "active" : ""} onClick={() => setBrief("video")}>Video</button>
              <button className={brief === "ai" ? "active" : ""} onClick={() => setBrief("ai")}>AI</button>
              <button className={brief === "joyun" ? "active" : ""} onClick={() => setBrief("joyun")}>Joyun</button>
              <button className={brief === "b2g2" ? "active" : ""} onClick={() => setBrief("b2g2")}>B2G2</button>
              <button className={brief === "global" ? "active" : ""} onClick={() => setBrief("global")}>Global</button>
            </div>

            <div className="filter">
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="all">All priorities</option>
                {["P0", "P1", "P2", "R0"].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>

            <div className="filter">
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="all">All statuses</option>
                {columns.map(([val, lbl]) => <option value={val} key={val}>{lbl}</option>)}
              </select>
            </div>

            <div className="filter">
              <select
                value={recentRange}
                onChange={(event) => setRecentRange(event.target.value)}
                aria-label="Filter cards by recent activity"
              >
                <option value="all">Recent: All time</option>
                <option value="1">Recent: Last 24 hours</option>
                <option value="3">Recent: Last 3 days</option>
                <option value="7">Recent: Last 7 days</option>
                <option value="15">Recent: Last 15 days</option>
                <option value="30">Recent: Last 30 days</option>
              </select>
            </div>

            {["brand", "content", "edit", "video", "performance", "administrator"].includes(currentRole) && (
              <div className="filter">
                <select
                  value={categoryFilter}
                  onChange={(event) => setCategoryFilter(event.target.value)}
                  aria-label="Filter cards by category"
                >
                  <option value="all">Category: All</option>
                  {availableCategories.map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              </div>
            )}

            <span className="result-count">{filtered.length} {brief === "all" ? "total" : brief} briefs</span>

            {!isBrandTeam && currentRole !== "administrator" && (
              <div className="view-toggle">
                <button className={view === "list" ? "active" : ""} onClick={() => setView("list")}><List size={18} />List</button>
                <button className={view === "board" ? "active" : ""} onClick={() => setView("board")}><LayoutDashboard size={18} />Board</button>
              </div>
            )}
          </section>

          {/* Brand Team: Folder Explorer / Admin: Horizontal Tabs + Split Timeline / Other Teams: Kanban Board or List */}
          {isBrandTeam ? (
            <BrandFolderView
              tasks={filtered}
              onOpen={(t) => setSelectedId(t.id)}
              onCreateBrief={() => setModalOpen(true)}
              writers={writers}
              users={users}
              onAssign={assignWriter}
            />
          ) : currentRole === "administrator" ? (
            <OpsAdminWorkspace
              tasks={filtered}
              users={users}
              writers={writers}
              editors={editors}
              onAssign={assignWriter}
              onAssignEditor={assignEditor}
              onBrandDecision={handleBrandDecision}
              onOpenDrawer={(t) => setSelectedId(t.id)}
            />
          ) : view === "board" ? (
            <Board
              tasks={filtered}
              role={currentRole}
              currentUserId={currentUserId}
              columns={columns}
              writers={writers}
              editors={editors}
              users={users}
              canAssignEditor={isEditingManager || currentRole === "administrator"}
              onOpen={(t) => setSelectedId(t.id)}
              onAssign={assignWriter}
              onAssignEditor={assignEditor}
            />
          ) : (
            <TaskList
              tasks={filtered}
              role={currentRole}
              writers={writers}
              editors={editors}
              users={users}
              canAssignEditor={isEditingManager || currentRole === "administrator"}
              onOpen={(t) => setSelectedId(t.id)}
              onAssign={assignWriter}
              onAssignEditor={assignEditor}
            />
          )}
            </>
          )}
        </main>
      </div>

      {/* Slide-out Drawer */}
      <Drawer
        task={selected}
        role={currentRole}
        users={users}
        writers={writers}
        editors={editors}
        canAssignEditor={isEditingManager || currentRole === "administrator"}
        isManager={isEditingManager || Boolean(currentUser?.isTeamLead)}
        isAdmin={currentRole === "administrator"}
        onClose={() => setSelectedId(null)}
        onAssign={assignWriter}
        onAssignEditor={assignEditor}
        onSubmitScript={handleSubmitScript}
        onSubmitVideo={handleSubmitVideo}
        onRequestContentChanges={handleRequestContentChanges}
        onSubmitFinalVideo={handleSubmitFinalVideo}
        onRequestVideoChanges={handleRequestVideoChanges}
        onAddContent={handleAddContent}
        onGoLive={handleGoLive}
        onHold={handleHold}
        onBrandDecision={handleBrandDecision}
        onReleaseDraftBrief={handleReleaseDraftBrief}
        viewerId={currentUser?.id}
      />

      {/* Modal for Creating Brief */}
      {modalOpen && <NewBriefModal onClose={() => setModalOpen(false)} onSubmit={handleCreateBrief} />}

      {/* Modal for Video Team Quick Submission */}
      {submitVideoModalOpen && (
        <SubmitVideoModal
          tasks={filtered}
          onClose={() => setSubmitVideoModalOpen(false)}
          onSubmit={(task, videoUrl, comment) => handleSubmitVideo(task, videoUrl, comment)}
        />
      )}

      {/* Toast Notification */}
      {toast && <div className="toast"><Check size={17} />{toast}</div>}
    </div>
  );
}
