"use client";

import React, { useEffect, useState, useMemo } from "react";
import { AppShell } from "@/components/AppShell";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { fetchApi } from "@/lib/api";
import {
  GitPullRequest, CheckCircle2, XCircle, AlertCircle,
  Clock, Search, FileCode, Check, RefreshCw, MessageSquare,
  ChevronRight, Sparkles, ShieldCheck, GitBranch, ArrowRight,
  Sliders, User, Users, FolderGit2
} from "lucide-react";

interface PullRequestSummary {
  id: string;
  pr_number: string;
  title: string;
  project_id: string;
  project_name: string;
  team_name: string;
  task_id?: string;
  author_id: string;
  author_name: string;
  author_initials: string;
  source_branch: string;
  target_branch: string;
  status: "pending" | "approved" | "changes_requested";
  story_points: number;
  automated_checks_passed: boolean;
  automated_checks_summary: string;
  diff_summary: string;
  review_feedback?: string;
  code_quality_score?: number;
  test_coverage_score?: number;
  modularity_score?: number;
  reviewed_by?: string;
  reviewed_at?: string;
  created_at: string;
}

interface PRFile {
  id: string;
  filename: string;
  change_type: string;
  additions: number;
  deletions: number;
  diff_content: string;
}

interface PRComment {
  id: string;
  file_id?: string;
  line_number?: number;
  author_name: string;
  author_role: string;
  comment_text: string;
  created_at: string;
}

interface PRDetailResponse {
  pr: PullRequestSummary;
  task?: {
    id: string;
    title: string;
    column_name: string;
    story_points: number;
    assignee_name: string;
  };
  files: PRFile[];
  comments: PRComment[];
  automated_checks: {
    all_passed: boolean;
    tests_run: number;
    tests_passed: number;
    tests_failed: number;
    cyclomatic_complexity: string;
    lint_errors: number;
    security_alerts: number;
    maintainability_rating: string;
  };
}

export default function TrainerCodeReviewsPage() {
  const { t, language } = useLanguage();
  const [prs, setPrs] = useState<PullRequestSummary[]>([]);
  const [counts, setCounts] = useState({ total: 0, pending: 0, approved: 0, changes_requested: 0 });
  const [loadingList, setLoadingList] = useState(true);
  const [activeFilter, setActiveFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [selectedPrId, setSelectedPrId] = useState<string | null>(null);
  const [prDetail, setPrDetail] = useState<PRDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);

  // Review action form state
  const [feedbackText, setFeedbackText] = useState("");
  const [qualityScore, setQualityScore] = useState(5);
  const [testScore, setTestScore] = useState(5);
  const [modularityScore, setModularityScore] = useState(4);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Inline comment form state
  const [activeCommentLine, setActiveCommentLine] = useState<number | null>(null);
  const [newCommentText, setNewCommentText] = useState("");
  const [commentLoading, setCommentLoading] = useState(false);

  // Load PR Queue
  const loadPrs = async () => {
    setLoadingList(true);
    try {
      const res = await fetchApi<{ prs: PullRequestSummary[]; counts: any }>("/trainer/reviews");
      setPrs(res.prs);
      setCounts(res.counts);
      if (!res.prs.some(pr => pr.id === selectedPrId)) {
        setSelectedPrId(res.prs[0]?.id ?? null);
        setPrDetail(null);
      }
    } catch (err: any) {
      setPrs([]);
      setCounts({ total: 0, pending: 0, approved: 0, changes_requested: 0 });
      setSelectedPrId(null);
      setPrDetail(null);
      setActionMessage({ type: "error", text: err?.detail || "Could not load code reviews" });
    } finally {
      setLoadingList(false);
    }
  };

  // Load detailed diff for selected PR
  const loadPrDetail = async (id: string) => {
    setLoadingDetail(true);
    setActionMessage(null);
    try {
      const res = await fetchApi<PRDetailResponse>(`/trainer/reviews/${id}`);
      setPrDetail(res);
      setSelectedFileIdx(0);
      setFeedbackText(res.pr.review_feedback || "");
      setQualityScore(res.pr.code_quality_score || 5);
      setTestScore(res.pr.test_coverage_score || 5);
      setModularityScore(res.pr.modularity_score || 4);
    } catch (err: any) {
      setPrDetail(null);
      setActionMessage({ type: "error", text: err?.detail || "Could not load this review" });
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    loadPrs();
  }, []);

  useEffect(() => {
    if (selectedPrId) {
      loadPrDetail(selectedPrId);
    }
  }, [selectedPrId]);

  const filteredPrs = useMemo(() => {
    return prs.filter((pr) => {
      if (activeFilter !== "all" && pr.status !== activeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          pr.title.toLowerCase().includes(q) ||
          pr.author_name.toLowerCase().includes(q) ||
          pr.pr_number.toLowerCase().includes(q) ||
          pr.team_name.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [prs, activeFilter, searchQuery]);

  // Submit Review Action (Approve / Request Changes)
  const handleReviewAction = async (action: "approve" | "request_changes") => {
    if (!selectedPrId) return;
    setActionLoading(true);
    setActionMessage(null);

    try {
      const res = await fetchApi<{ success: boolean; message: string; status: string }>(
        `/trainer/reviews/${selectedPrId}/action`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            review_feedback: feedbackText.trim() || (action === "approve" ? "Approved with flying colors." : "Revisions needed."),
            code_quality_score: qualityScore,
            test_coverage_score: testScore,
            modularity_score: modularityScore,
            score_percent: action === "approve" ? 94 : 75
          })
        }
      );

      setActionMessage({
        type: "success",
        text: res.message
      });

      // Update PR state locally
      setPrDetail((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pr: {
            ...prev.pr,
            status: action === "approve" ? "approved" : "changes_requested",
            review_feedback: feedbackText
          }
        };
      });

      // Reload PR list in background to sync counts
      loadPrs();
    } catch (err: any) {
      setActionMessage({ type: "error", text: err?.detail || "Review not saved. Please retry." });
    } finally {
      setActionLoading(false);
    }
  };

  // Add Inline Comment
  const handleAddInlineComment = async (fileId: string, lineNumber: number) => {
    if (!selectedPrId || !newCommentText.trim()) return;
    setCommentLoading(true);

    try {
      const res = await fetchApi<{ success: boolean; comment: PRComment }>(
        `/trainer/reviews/${selectedPrId}/comments`,
        {
          method: "POST",
          body: JSON.stringify({
            file_id: fileId,
            line_number: lineNumber,
            comment_text: newCommentText.trim()
          })
        }
      );

      setPrDetail((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          comments: [...prev.comments, res.comment]
        };
      });

      setNewCommentText("");
      setActiveCommentLine(null);
    } catch (err: any) {
      setActionMessage({ type: "error", text: err?.detail || "Comment not saved. Please retry." });
    } finally {
      setCommentLoading(false);
    }
  };

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_reviews.title")} pageSubtitle={t("trainer_reviews.subtitle")}>
        <HowItWorks topic="code_review" steps={4} className="mb-4 max-w-6xl" />
        <div className="max-w-[1600px] space-y-6 pb-12">
          {!prDetail && actionMessage?.type === "error" && <p role="alert" className="text-body text-danger">{actionMessage.text}</p>}

          {/* Main Two-Panel Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT PANEL: PR Queue (4 cols) */}
            <div className="lg:col-span-4 bg-surface rounded-[20px] border border-line shadow-card flex flex-col h-[calc(100vh-170px)] overflow-hidden">
              {/* Queue Header & Search */}
              <div className="p-4 border-b border-line space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                    <GitPullRequest className="w-4 h-4 text-[var(--tr-text)]" />
                    <span>{t("trainer_reviews.pr_queue")}</span>
                  </h2>
                  <span className="text-caption font-semibold px-2 py-0.5 rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]">
                    {counts.pending} {language === "ta" ? "நிலுவையில்" : "Pending"}
                  </span>
                </div>

                {/* Search */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("trainer_reviews.search_placeholder")}
                    className="tr-focus h-10 w-full rounded-full border border-line bg-surface-2 pl-9 pr-4 text-label text-ink placeholder:text-subtle"
                  />
                </div>

                {/* Status Filter Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-1">
                  {[
                    { id: "all", label: t("trainer_reviews.filter_all"), count: counts.total },
                    { id: "pending", label: t("trainer_reviews.filter_pending"), count: counts.pending },
                    { id: "approved", label: t("trainer_reviews.filter_approved"), count: counts.approved },
                    { id: "changes_requested", label: t("trainer_reviews.filter_changes_requested"), count: counts.changes_requested }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveFilter(tab.id)}
                      className={`px-2.5 py-1 rounded-full text-caption font-semibold whitespace-nowrap transition cursor-pointer flex items-center gap-1.5 ${
                        activeFilter === tab.id
                          ? "tr-primary shadow-card"
                          : "bg-line-soft text-muted hover:text-ink"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className={`text-caption px-1.5 py-0.2 rounded-full ${
                        activeFilter === tab.id ? "bg-surface/25" : "bg-surface text-ink-soft"
                      }`}>
                        {tab.count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* PR Cards List */}
              <div className="flex-1 overflow-y-auto divide-y divide-line-soft p-2 space-y-1">
                {loadingList ? (
                  <div className="p-4 space-y-3">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-24 bg-surface-2 rounded-[16px] animate-pulse" />
                    ))}
                  </div>
                ) : filteredPrs.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <GitPullRequest className="w-8 h-8 text-subtle mx-auto" />
                    <p className="text-xs font-semibold text-ink">{t("trainer_reviews.no_prs")}</p>
                    <p className="text-caption text-muted">{t("trainer_reviews.no_prs_desc")}</p>
                  </div>
                ) : (
                  filteredPrs.map((item) => {
                    const isSelected = item.id === selectedPrId;
                    return (
                      <div
                        key={item.id}
                        onClick={() => setSelectedPrId(item.id)}
                        className={`p-3.5 rounded-[16px] cursor-pointer transition-all border ${
                          isSelected
                            ? "bg-[var(--tr-soft)] border-[var(--tr-accent)] shadow-card"
                            : "bg-surface hover:bg-surface-2 border-transparent"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--tr-text)]">
                            {item.pr_number}
                          </span>
                          <span
                            className={`text-caption font-semibold px-2 py-0.5 rounded-full ${
                              item.status === "approved"
                                ? "bg-success-soft text-success"
                                : item.status === "changes_requested"
                                ? "bg-danger-soft text-danger"
                                : "bg-warning-soft text-warning"
                            }`}
                          >
                            {item.status === "approved"
                              ? t("trainer_reviews.status_approved")
                              : item.status === "changes_requested"
                              ? t("trainer_reviews.status_changes_requested")
                              : t("trainer_reviews.status_pending")}
                          </span>
                        </div>

                        <h4 className="text-xs font-semibold text-ink mt-1 line-clamp-2">
                          {item.title}
                        </h4>

                        <div className="flex items-center gap-2 mt-2 text-caption text-muted">
                          <div className="w-5 h-5 rounded-full tr-primary flex items-center justify-center font-semibold text-caption">
                            {item.author_initials}
                          </div>
                          <span className="font-semibold text-ink truncate">{item.author_name}</span>
                          <span>·</span>
                          <span className="truncate">{item.team_name}</span>
                        </div>

                        <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-line/60 text-caption text-subtle">
                          <span className="font-semibold text-success">
                            {item.automated_checks_passed ? "✓ Checks Passed" : "⚠ Checks Warning"}
                          </span>
                          <span>{item.story_points} pts</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* RIGHT PANEL: Code Diff & Review Evaluation Console (8 cols) */}
            <div className="lg:col-span-8 bg-surface rounded-[20px] border border-line shadow-card flex flex-col h-[calc(100vh-170px)] overflow-hidden">
              {loadingDetail || !prDetail ? (
                <div className="p-8 space-y-6 animate-pulse">
                  <div className="h-20 bg-line-soft rounded-[16px]" />
                  <div className="h-32 bg-line-soft rounded-[16px]" />
                  <div className="h-64 bg-line-soft rounded-[16px]" />
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto divide-y divide-line">
                  {/* PR Header Bar */}
                  <div className="p-6 space-y-4 bg-surface">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-[var(--tr-text)] bg-[var(--tr-soft)] px-2 py-0.5 rounded-full">
                            {prDetail.pr.pr_number}
                          </span>
                          <span className="text-xs font-semibold text-muted">
                            {prDetail.pr.project_name} · {prDetail.pr.team_name}
                          </span>
                          <span
                            className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                              prDetail.pr.status === "approved"
                                ? "bg-success-soft text-success"
                                : prDetail.pr.status === "changes_requested"
                                ? "bg-danger-soft text-danger"
                                : "bg-warning-soft text-warning"
                            }`}
                          >
                            {prDetail.pr.status === "approved"
                              ? t("trainer_reviews.status_approved")
                              : prDetail.pr.status === "changes_requested"
                              ? t("trainer_reviews.status_changes_requested")
                              : t("trainer_reviews.status_pending")}
                          </span>
                        </div>

                        <h2 className="text-lg font-semibold text-ink mt-1.5">
                          {prDetail.pr.title}
                        </h2>
                      </div>

                      <div className="text-right flex-shrink-0">
                        <div className="text-caption text-muted font-medium">
                          {prDetail.pr.created_at}
                        </div>
                        <div className="text-xs font-semibold text-ink mt-0.5">
                          {prDetail.pr.story_points} {t("trainer_reviews.story_points")}
                        </div>
                      </div>
                    </div>

                    {/* Branch Merge Target Indicator */}
                    <div className="flex items-center gap-2 text-xs bg-surface-2 border border-line px-3.5 py-2 rounded-[16px] text-ink-soft">
                      <GitBranch className="w-4 h-4 text-[var(--tr-text)]" />
                      <span className="font-semibold text-ink">{prDetail.pr.author_name}</span>
                      <span>{t("trainer_reviews.branch_merge_target")}</span>
                      <code className="px-2 py-0.5 rounded bg-line font-mono text-caption text-ink font-semibold">
                        {prDetail.pr.target_branch}
                      </code>
                      <span>{t("trainer_reviews.from_branch")}</span>
                      <code className="px-2 py-0.5 rounded bg-line font-mono text-caption text-ink font-semibold">
                        {prDetail.pr.source_branch}
                      </code>
                    </div>

                    {/* Automated Checks Summary Card */}
                    <div className="bg-success-faint border border-success-line rounded-[16px] p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-2 text-xs font-semibold text-success">
                          <ShieldCheck className="w-4 h-4 text-success" />
                          <span>{t("trainer_reviews.automated_checks_passed")}</span>
                        </span>
                        <span className="text-caption font-semibold text-success">
                          Maintainability: {prDetail.automated_checks.maintainability_rating}
                        </span>
                      </div>

                      <p className="text-caption text-success">
                        {t("trainer_reviews.automated_checks_desc")}
                      </p>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-success-soft text-caption">
                        <div>
                          <span className="text-success font-semibold">Automated Tests: </span>
                          <span className="font-semibold text-success">
                            {prDetail.automated_checks.tests_passed}/{prDetail.automated_checks.tests_run} Passed
                          </span>
                        </div>
                        <div>
                          <span className="text-success font-semibold">AST Complexity: </span>
                          <span className="font-semibold text-success">
                            {prDetail.automated_checks.cyclomatic_complexity}
                          </span>
                        </div>
                        <div>
                          <span className="text-success font-semibold">Lint Violations: </span>
                          <span className="font-semibold text-success">
                            {prDetail.automated_checks.lint_errors}
                          </span>
                        </div>
                        <div>
                          <span className="text-success font-semibold">Security Alerts: </span>
                          <span className="font-semibold text-success">
                            {prDetail.automated_checks.security_alerts} Clean
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* File Selector Tabs */}
                  <div className="px-6 py-2.5 bg-surface-2 border-b border-line flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-1">
                      {prDetail.files.map((file, idx) => (
                        <button
                          key={file.id}
                          onClick={() => {
                            setSelectedFileIdx(idx);
                            setActiveCommentLine(null);
                          }}
                          className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                            selectedFileIdx === idx
                              ? "bg-surface text-[var(--tr-text)] shadow-card border border-line-strong"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          <FileCode className="w-3.5 h-3.5" />
                          <span>{file.filename}</span>
                          <span className="text-caption text-success">+{file.additions}</span>
                          <span className="text-caption text-danger">-{file.deletions}</span>
                        </button>
                      ))}
                    </div>

                    <span className="text-xs text-subtle font-semibold flex-shrink-0">
                      {prDetail.files.length} {t("trainer_reviews.files_changed")}
                    </span>
                  </div>

                  {/* Code Diff Viewer */}
                  <div className="p-6 bg-surface font-mono text-xs">
                    {prDetail.files[selectedFileIdx] && (
                      <div className="border border-line rounded-[16px] overflow-hidden shadow-card">
                        <div className="bg-line-soft px-4 py-2 border-b border-line flex items-center justify-between font-sans text-xs">
                          <span className="font-semibold text-ink">
                            {prDetail.files[selectedFileIdx].filename}
                          </span>
                          <span className="text-caption text-muted">
                            Unified Diff View
                          </span>
                        </div>

                        <div className="divide-y divide-line-soft overflow-x-auto">
                          {prDetail.files[selectedFileIdx].diff_content.split("\n").map((line, lineIdx) => {
                            const isAdded = line.startsWith("+");
                            const isDeleted = line.startsWith("-");
                            const isHunk = line.startsWith("@@");
                            const lineNumber = lineIdx + 1;

                            // Comments on this line
                            const lineComments = prDetail.comments.filter(
                              (c) => c.line_number === lineNumber || (lineIdx === 4 && c.line_number === 38)
                            );

                            return (
                              <React.Fragment key={lineIdx}>
                                <div
                                  className={`group flex items-start text-xs font-mono transition-colors ${
                                    isAdded
                                      ? "bg-success-faint text-success"
                                      : isDeleted
                                      ? "bg-danger-faint text-danger"
                                      : isHunk
                                      ? "bg-[var(--tr-soft)] text-[var(--tr-text)] font-semibold"
                                      : "bg-surface text-ink-soft hover:bg-surface-2"
                                  }`}
                                >
                                  {/* Line Number / Comment trigger */}
                                  <div
                                    onClick={() => setActiveCommentLine(activeCommentLine === lineNumber ? null : lineNumber)}
                                    title="Click to comment on this line"
                                    className="w-12 py-1 px-2 text-right select-none text-caption text-subtle group-hover:text-[var(--tr-text)] cursor-pointer border-r border-line flex-shrink-0"
                                  >
                                    {lineNumber}
                                  </div>

                                  {/* Line prefix */}
                                  <div className="w-5 py-1 text-center select-none font-semibold text-caption flex-shrink-0">
                                    {isAdded ? "+" : isDeleted ? "-" : " "}
                                  </div>

                                  {/* Line text */}
                                  <div className="py-1 pr-4 whitespace-pre flex-1 overflow-x-auto">
                                    {line.replace(/^[+-]/, "")}
                                  </div>
                                </div>

                                {/* Render existing line comments */}
                                {lineComments.map((comment) => (
                                  <div
                                    key={comment.id}
                                    className="bg-[var(--tr-soft)] border-l-4 border-[var(--tr-accent)] p-3 text-xs font-sans space-y-1 mx-4 my-1 rounded-r-lg"
                                  >
                                    <div className="flex items-center justify-between text-caption">
                                      <span className="font-semibold text-ink">
                                        {comment.author_name} ({comment.author_role})
                                      </span>
                                      <span className="text-subtle">{comment.created_at}</span>
                                    </div>
                                    <p className="text-ink-soft text-xs">{comment.comment_text}</p>
                                  </div>
                                ))}

                                {/* Inline comment composer when line clicked */}
                                {activeCommentLine === lineNumber && (
                                  <div className="p-3 bg-surface-2 border-y border-line-strong font-sans text-xs space-y-2">
                                    <div className="font-semibold text-ink">
                                      {t("trainer_reviews.add_inline_comment")} {lineNumber}
                                    </div>
                                    <textarea
                                      rows={2}
                                      value={newCommentText}
                                      onChange={(e) => setNewCommentText(e.target.value)}
                                      placeholder="Provide technical guidance on this line..."
                                      className="tr-focus w-full rounded-[12px] border border-line bg-surface-2 p-2 text-xs text-ink font-sans"
                                    />
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        onClick={() => setActiveCommentLine(null)}
                                        className="tr-focus tr-ghost px-3 py-1 rounded-full text-xs font-medium cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        onClick={() => handleAddInlineComment(prDetail.files[selectedFileIdx].id, lineNumber)}
                                        disabled={commentLoading || !newCommentText.trim()}
                                        className="tr-focus tr-primary px-3 py-1 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50"
                                      >
                                        {commentLoading ? "Posting..." : t("trainer_reviews.submit_comment")}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Review Evaluation & Action Console */}
                  <div className="p-6 bg-surface-2 border-t border-line space-y-5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
                        <Sliders className="w-4 h-4 text-[var(--tr-text)]" />
                        <span>{t("trainer_reviews.rubrics_heading")}</span>
                      </h3>
                      <span className="text-caption text-muted">
                        Ratings reflect on student portfolio and verified credentials
                      </span>
                    </div>

                    {/* Rubric Sliders */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="bg-surface-2 p-4 rounded-[16px] space-y-2">
                        <div className="flex justify-between text-xs font-semibold text-ink">
                          <span>{t("trainer_reviews.rubric_code_quality")}</span>
                          <span className="text-[var(--tr-text)]">{qualityScore} / 5</span>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="5"
                          value={qualityScore}
                          onChange={(e) => setQualityScore(Number(e.target.value))}
                          className="w-full accent-[var(--tr-accent)] cursor-pointer"
                        />
                      </div>

                      <div className="bg-surface-2 p-4 rounded-[16px] space-y-2">
                        <div className="flex justify-between text-xs font-semibold text-ink">
                          <span>{t("trainer_reviews.rubric_test_coverage")}</span>
                          <span className="text-[var(--tr-text)]">{testScore} / 5</span>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="5"
                          value={testScore}
                          onChange={(e) => setTestScore(Number(e.target.value))}
                          className="w-full accent-[var(--tr-accent)] cursor-pointer"
                        />
                      </div>

                      <div className="bg-surface-2 p-4 rounded-[16px] space-y-2">
                        <div className="flex justify-between text-xs font-semibold text-ink">
                          <span>{t("trainer_reviews.rubric_modularity")}</span>
                          <span className="text-[var(--tr-text)]">{modularityScore} / 5</span>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="5"
                          value={modularityScore}
                          onChange={(e) => setModularityScore(Number(e.target.value))}
                          className="w-full accent-[var(--tr-accent)] cursor-pointer"
                        />
                      </div>
                    </div>

                    {/* Review Feedback Textarea */}
                    <div>
                      <label className="block text-xs font-semibold text-ink mb-1.5">
                        {t("trainer_reviews.review_feedback_label")}
                      </label>
                      <textarea
                        rows={3}
                        value={feedbackText}
                        onChange={(e) => setFeedbackText(e.target.value)}
                        placeholder={t("trainer_reviews.review_feedback_placeholder")}
                        className="tr-focus w-full rounded-[14px] border border-line bg-surface-2 px-4 py-2.5 text-label text-ink placeholder:text-subtle"
                      />
                    </div>

                    {/* Feedback Toast */}
                    {actionMessage && (
                      <div
                        className={`p-3 rounded-[16px] text-xs font-semibold flex items-center gap-2 ${
                          actionMessage.type === "success"
                            ? "bg-success-soft text-success border border-success-line"
                            : "bg-danger-soft text-danger border border-danger-line"
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                        <span>{actionMessage.text}</span>
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2">
                      <button
                        onClick={() => handleReviewAction("request_changes")}
                        disabled={actionLoading}
                        className="tr-focus w-full sm:w-auto h-10 px-5 rounded-full bg-warning-soft text-warning hover:bg-warning-line text-label font-semibold transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <AlertCircle className="w-4 h-4" />
                        <span>{t("trainer_reviews.action_request_changes")}</span>
                      </button>

                      <button
                        onClick={() => handleReviewAction("approve")}
                        disabled={actionLoading}
                        className="tr-focus tr-primary w-full sm:w-auto h-10 px-6 rounded-full text-label font-semibold transition-opacity cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <Check className="w-4 h-4" />
                        <span>Approve review</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </AppShell>
    </RoleGuard>
  );
}
