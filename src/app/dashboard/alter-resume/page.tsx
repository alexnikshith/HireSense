"use client";

import { motion } from "framer-motion";
import {
  Sparkles, Wand2, Edit3, CheckCircle2, AlertCircle, ArrowRight,
  Upload, Save, Download, Copy, Undo2, Target, Trash2, FileText, Check
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { getApiBaseUrl } from "@/lib/api";

export default function AlterResumePage() {
  const [draftTitle, setDraftTitle] = useState("Tailored Resume Draft");
  const [currentDraftId, setCurrentDraftId] = useState<string | null>(null);
  const [editorText, setEditorText] = useState(
    "- worked on implementing backend features\n- helped the frontend team integrate new API endpoints\n- did code reviews for junior developers\n- Developed high-throughput microservices handling 50k+ active users"
  );
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [targetJd, setTargetJd] = useState("");
  const [loading, setLoading] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");

  const [optimizedResults, setOptimizedResults] = useState<any[]>([]);
  const [summaryMeta, setSummaryMeta] = useState<any>(null);
  const [engineLabel, setEngineLabel] = useState<string>("");
  const [exportingDocx, setExportingDocx] = useState(false);
  const [savedDrafts, setSavedDrafts] = useState<any[]>([]);
  const [savedResumes, setSavedResumes] = useState<any[]>([]);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const username = localStorage.getItem("user_name") || "";
    const lastJd = localStorage.getItem("last_job_description") || "";
    if (lastJd) setTargetJd(lastJd);

    if (username) {
      const savedLocalText = localStorage.getItem(`alter_draft_text_${username}`);
      const savedLocalTitle = localStorage.getItem(`alter_draft_title_${username}`);
      const savedLocalJd = localStorage.getItem(`alter_draft_jd_${username}`);
      if (savedLocalText) setEditorText(savedLocalText);
      if (savedLocalTitle) setDraftTitle(savedLocalTitle);
      if (savedLocalJd) setTargetJd(savedLocalJd);
    }

    const loadSavedData = async () => {
      if (!username) return;
      try {
        const [draftsRes, resumesRes] = await Promise.all([
          fetch(`${getApiBaseUrl()}/api/altered-resumes?username=${encodeURIComponent(username)}`),
          fetch(`${getApiBaseUrl()}/api/resumes?username=${encodeURIComponent(username)}`),
        ]);
        if (draftsRes.ok) {
          const d = await draftsRes.json();
          const draftsList = d.drafts || [];
          setSavedDrafts(draftsList);
          if (!localStorage.getItem(`alter_draft_text_${username}`) && draftsList.length > 0) {
            setEditorText(draftsList[0].full_text || "");
            setDraftTitle(draftsList[0].title || "Tailored Resume Draft");
            setCurrentDraftId(draftsList[0].id);
            if (draftsList[0].target_jd) setTargetJd(draftsList[0].target_jd);
          }
        }
        if (resumesRes.ok) {
          const r = await resumesRes.json();
          const list = r.resumes || [];
          setSavedResumes(list);
          // Preload bullets from primary saved resume only if user has no local or saved draft yet
          if (!localStorage.getItem(`alter_draft_text_${username}`)) {
            const primary = list.find((item: any) => item.parsed?.bullets?.length > 0);
            if (primary) {
              setEditorText(primary.parsed.bullets.map((b: string) => `- ${b}`).join("\n"));
              setDraftTitle(`${primary.filename.replace(/\.[^.]+$/, "")} - Tailored`);
            }
          }
        }
      } catch (e) {
        console.error("Failed to load saved resume data:", e);
      }
    };

    loadSavedData();
  }, []);

  useEffect(() => {
    const username = localStorage.getItem("user_name") || "";
    if (!username) return;
    localStorage.setItem(`alter_draft_text_${username}`, editorText);
    localStorage.setItem(`alter_draft_title_${username}`, draftTitle);
    localStorage.setItem(`alter_draft_jd_${username}`, targetJd);
  }, [editorText, draftTitle, targetJd]);

  const handleLoadFromSavedResume = (resume: any) => {
    const bullets = resume.parsed?.bullets || [];
    if (bullets.length > 0) {
      setHistoryStack((prev) => [...prev, editorText]);
      setEditorText(bullets.map((b: string) => `- ${b}`).join("\n"));
      setDraftTitle(`${resume.filename.replace(/\.[^.]+$/, "")} - Tailored`);
      setCurrentDraftId(null);
      setOptimizedResults([]);
      setStatusMsg(`Loaded ${bullets.length} bullets from ${resume.filename}.`);
      setTimeout(() => setStatusMsg(""), 3000);
    } else if (resume.raw_text) {
      const lines = resume.raw_text
        .split("\n")
        .map((l: string) => l.trim())
        .filter((l: string) => l.split(/\s+/).length >= 5)
        .slice(0, 15);
      setHistoryStack((prev) => [...prev, editorText]);
      setEditorText(lines.map((l: string) => `- ${l}`).join("\n"));
      setDraftTitle(`${resume.filename.replace(/\.[^.]+$/, "")} - Tailored`);
    }
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPdf(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`${getApiBaseUrl()}/api/alter-resume/extract`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to parse PDF");
      const bullets: string[] = data.bullets || [];
      if (bullets.length === 0) {
        throw new Error("No bullet points found in PDF.");
      }
      setHistoryStack((prev) => [...prev, editorText]);
      setEditorText(bullets.map((b) => `- ${b}`).join("\n"));
      setDraftTitle(`${file.name.replace(/\.[^.]+$/, "")} - Tailored`);
      setCurrentDraftId(null);
      setOptimizedResults([]);
      setStatusMsg(`Extracted ${bullets.length} bullets from ${file.name}.`);
      setTimeout(() => setStatusMsg(""), 4000);
    } catch (err: any) {
      setError(err.message || "Failed to extract bullets.");
    } finally {
      setUploadingPdf(false);
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  };

  const handleOptimize = async () => {
    const lines = editorText
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const cleanBullets = lines.map((line) => line.replace(/^[•\-\*–▪]\s*/, ""));

    if (cleanBullets.length === 0) {
      setError("Please write, paste, or load at least one bullet point first.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch(`${getApiBaseUrl()}/api/optimize-bullets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bullets: cleanBullets,
          job_description: targetJd,
          full_text: editorText,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Optimization failed");

      setOptimizedResults(data.optimized || []);
      setSummaryMeta(data.summary || null);
      setEngineLabel(data.ai_powered ? `Gemini (${data.engine})` : "Smart Grammar & JD Engine");
    } catch (err: any) {
      setError(err.message || "An error occurred during optimization.");
    } finally {
      setLoading(false);
    }
  };

  const handleApplySuggestion = (original: string, suggestion: string) => {
    setHistoryStack((prev) => [...prev, editorText]);
    const lines = editorText.split("\n");
    const updatedLines = lines.map((line) => {
      const clean = line.replace(/^[•\-\*–▪]\s*/, "").trim();
      if (clean === original) {
        const prefixMatch = line.match(/^[•\-\*–▪]\s*/);
        const prefix = prefixMatch ? prefixMatch[0] : "- ";
        return `${prefix}${suggestion}`;
      }
      return line;
    });

    setEditorText(updatedLines.join("\n"));
    setOptimizedResults((prev) =>
      prev.map((item) =>
        item.original === original
          ? { ...item, original: suggestion, status: "strong", reason: "Applied tailored rewrite!", suggestions: [] }
          : item
      )
    );
  };

  const handleUndo = () => {
    if (historyStack.length === 0) return;
    const prevText = historyStack[historyStack.length - 1];
    setHistoryStack((prev) => prev.slice(0, -1));
    setEditorText(prevText);
  };

  const handleSaveDraft = async () => {
    const username = localStorage.getItem("user_name") || "";
    if (!username) return;
    setSavingDraft(true);
    setError("");
    try {
      const bullets = editorText
        .split("\n")
        .map((l) => l.replace(/^[•\-\*–▪]\s*/, "").trim())
        .filter(Boolean);

      const res = await fetch(`${getApiBaseUrl()}/api/altered-resumes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          draft_id: currentDraftId,
          title: draftTitle,
          bullets,
          full_text: editorText,
          target_jd: targetJd,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Save failed");

      setCurrentDraftId(data.draft.id);
      setSavedDrafts((prev) => {
        const filtered = prev.filter((d) => d.id !== data.draft.id);
        return [data.draft, ...filtered];
      });
      setStatusMsg("Draft saved to your account database.");
      setTimeout(() => setStatusMsg(""), 3500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingDraft(false);
    }
  };

  const handleDeleteDraft = async (id: string) => {
    const username = localStorage.getItem("user_name") || "";
    await fetch(`${getApiBaseUrl()}/api/altered-resumes/${encodeURIComponent(id)}?username=${encodeURIComponent(username)}`, {
      method: "DELETE",
    });
    setSavedDrafts((prev) => prev.filter((d) => d.id !== id));
    if (currentDraftId === id) setCurrentDraftId(null);
  };

  const handleCopyAll = async () => {
    await navigator.clipboard.writeText(editorText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([`${draftTitle}\n${"=".repeat(draftTitle.length)}\n\n${editorText}`], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${draftTitle.toLowerCase().replace(/\s+/g, "_")}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadDocx = async () => {
    setExportingDocx(true);
    try {
      const bullets = editorText
        .split("\n")
        .map((l) => l.replace(/^[•\-\*–▪]\s*/, "").trim())
        .filter(Boolean);
      const res = await fetch(`${getApiBaseUrl()}/api/alter-resume/export-docx`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draftTitle,
          bullets,
          summary: summaryMeta?.tailored_summary || "",
        }),
      });
      if (!res.ok) throw new Error("Failed to export DOCX");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${draftTitle.toLowerCase().replace(/\s+/g, "_")}.docx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err.message || "DOCX export failed.");
    } finally {
      setExportingDocx(false);
    }
  };

  const handleExportPdf = () => {
    const win = window.open("", "_blank", "width=850,height=900");
    if (!win) return;
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const bulletsHtml = editorText
      .split("\n")
      .map((l) => l.replace(/^[•\-\*–▪]\s*/, "").trim())
      .filter(Boolean)
      .map((b) => `<li style="margin-bottom:8px;line-height:1.5;">${esc(b)}</li>`)
      .join("");

    win.document.write(`<!doctype html><html><head><title>${esc(draftTitle)}</title></head>
      <body style="font-family:Arial,Helvetica,sans-serif;max-width:740px;margin:40px auto;color:#111827;">
        <h1 style="font-size:20px;border-bottom:2px solid #111827;padding-bottom:6px;margin-bottom:14px;">${esc(draftTitle)}</h1>
        ${summaryMeta?.tailored_summary
        ? `<p style="font-size:13px;line-height:1.5;color:#374151;margin-bottom:18px;"><strong>Summary:</strong> ${esc(
          summaryMeta.tailored_summary
        )}</p>`
        : ""
      }
        <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:1px;color:#4b5563;">Experience Highlights</h2>
        <ul style="padding-left:20px;font-size:13px;">${bulletsHtml}</ul>
        <script>window.onload = function(){ window.print(); };</script>
      </body></html>`);
    win.document.close();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Alter Resume</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Load your resume, tailor bullets to a target job description, save drafts to your account, and export cleanly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input ref={pdfInputRef} type="file" accept=".pdf,.docx,.txt" onChange={handlePdfUpload} className="hidden" />
          <button
            onClick={() => pdfInputRef.current?.click()}
            disabled={uploadingPdf}
            className="px-4 py-2.5 bg-muted text-foreground font-bold rounded-xl flex items-center gap-2 text-xs border border-border hover:bg-muted/80 transition-all"
          >
            <Upload size={14} /> {uploadingPdf ? "Extracting..." : "Load PDF / DOCX"}
          </button>

          <button
            onClick={handleSaveDraft}
            disabled={savingDraft}
            className="px-4 py-2.5 bg-white text-foreground font-bold rounded-xl flex items-center gap-2 text-xs border border-border hover:bg-muted/50 transition-all"
          >
            <Save size={14} /> {savingDraft ? "Saving..." : "Save Draft"}
          </button>

          <button
            onClick={handleOptimize}
            disabled={loading}
            className="px-5 py-2.5 bg-primary text-primary-foreground font-bold rounded-xl flex items-center gap-2 text-xs shadow-sm hover:opacity-90 transition-all disabled:opacity-50"
          >
            <Sparkles size={14} />
            {loading ? "Analyzing..." : "AI Optimize & Tailor"}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 size={14} /> {statusMsg}
        </div>
      )}

      {/* Quick Load from Saved Resumes or Drafts */}
      {(savedResumes.length > 0 || savedDrafts.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 bg-muted/30 p-3 rounded-2xl border border-border">
          {savedResumes.length > 0 && (
            <>
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground px-2">
                Your Uploaded Resumes:
              </span>
              {savedResumes.slice(0, 4).map((r) => (
                <button
                  key={r.id}
                  onClick={() => handleLoadFromSavedResume(r)}
                  className="px-3 py-1.5 bg-white border border-border rounded-xl text-xs font-semibold hover:border-primary/50 transition-all flex items-center gap-1.5"
                >
                  <FileText size={12} className="text-primary" /> {r.filename}
                </button>
              ))}
            </>
          )}
          {savedDrafts.length > 0 && (
            <>
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground px-2 ml-2">
                Saved Drafts:
              </span>
              {savedDrafts.slice(0, 4).map((d) => (
                <div key={d.id} className="inline-flex items-center bg-white border border-border rounded-xl overflow-hidden">
                  <button
                    onClick={() => {
                      setHistoryStack((prev) => [...prev, editorText]);
                      setEditorText(d.full_text);
                      setDraftTitle(d.title);
                      setTargetJd(d.target_jd || "");
                      setCurrentDraftId(d.id);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold hover:text-primary transition-all"
                  >
                    {d.title}
                  </button>
                  <button
                    onClick={() => handleDeleteDraft(d.id)}
                    className="px-2 py-1.5 text-muted-foreground hover:text-red-600 border-l border-border"
                    title="Delete draft"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Editor + Target JD */}
        <div className="lg:col-span-6 flex flex-col space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              className="flex-1 min-w-[220px] text-xs font-bold uppercase tracking-wider text-foreground bg-transparent border-b border-border focus:border-primary focus:outline-none py-1"
            />
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleUndo}
                disabled={historyStack.length === 0}
                className="px-2.5 py-1 bg-muted rounded-lg text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40"
              >
                <Undo2 size={12} /> Undo
              </button>
              <button
                onClick={handleCopyAll}
                className="px-2.5 py-1 bg-muted rounded-lg text-[11px] font-semibold flex items-center gap-1"
              >
                {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                onClick={handleDownloadTxt}
                className="px-2.5 py-1 bg-muted rounded-lg text-[11px] font-semibold flex items-center gap-1"
              >
                <Download size={12} /> TXT
              </button>
              <button
                onClick={handleDownloadDocx}
                disabled={exportingDocx}
                className="px-2.5 py-1 bg-muted rounded-lg text-[11px] font-semibold flex items-center gap-1"
              >
                <Download size={12} /> {exportingDocx ? "..." : "DOCX"}
              </button>
              <button
                onClick={handleExportPdf}
                className="px-2.5 py-1 bg-foreground text-background rounded-lg text-[11px] font-semibold flex items-center gap-1"
              >
                <Download size={12} /> PDF
              </button>
            </div>
          </div>

          <div className="relative flex-1 min-h-[340px] bg-muted/30 border border-border rounded-[2rem] p-5 focus-within:border-primary/50 transition-all flex flex-col">
            <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2 flex items-center gap-1.5">
              <Edit3 size={12} className="text-primary" /> Resume Bullet Points (one per line)
            </div>
            <textarea
              value={editorText}
              onChange={(e) => setEditorText(e.target.value)}
              placeholder="Paste or load your resume bullet points here..."
              className="w-full flex-1 min-h-[280px] bg-transparent border-none text-foreground text-sm font-mono focus:outline-none resize-none leading-relaxed"
            />
          </div>

          {/* Target Job Description for Tailoring */}
          <div className="bg-muted/20 border border-border rounded-[2rem] p-5 space-y-2">
            <label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
              <Target size={12} className="text-primary" /> Target Job Description (Optional — unlocks keyword tailoring)
            </label>
            <textarea
              value={targetJd}
              onChange={(e) => setTargetJd(e.target.value)}
              placeholder="Paste target job description to inject missing skills and generate a tailored summary..."
              className="w-full h-28 bg-white border border-border rounded-xl p-3 text-xs text-foreground focus:outline-none focus:border-primary resize-none"
            />
          </div>

          {error && (
            <div className="p-4 bg-red-50 text-red-600 rounded-xl border border-red-200 text-xs flex items-center gap-2">
              <AlertCircle size={14} /> {error}
            </div>
          )}
        </div>

        {/* Right: AI Insights & Tailored Suggestions */}
        <div className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between px-2">
            <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
              <Wand2 size={14} className="text-primary" /> AI Insights &amp; Tailored Rewrites
            </span>
            {optimizedResults.length > 0 && (
              <span className="text-[10px] text-muted-foreground">Click any rewrite to apply it</span>
            )}
          </div>

          {summaryMeta && (
            <div className="p-5 bg-white border border-border rounded-2xl space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-foreground">Bullet Strength Score</span>
                <div className="flex items-center gap-2">
                  {engineLabel && (
                    <span className="px-2 py-0.5 bg-primary/10 text-primary rounded-full text-[10px] font-bold">
                      {engineLabel}
                    </span>
                  )}
                  <span className="text-sm font-extrabold text-primary">{summaryMeta.strength_score}% ({summaryMeta.strong_bullets}/{summaryMeta.total_bullets} strong)</span>
                </div>
              </div>
              {summaryMeta.missing_jd_skills?.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold uppercase text-muted-foreground mb-1.5">Missing Target JD Keywords</p>
                  <div className="flex flex-wrap gap-1.5">
                    {summaryMeta.missing_jd_skills.map((kw: string) => (
                      <span key={kw} className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded text-[10px] font-bold">
                        + {kw}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {summaryMeta.tailored_summary && (
                <div className="p-3 bg-muted/30 rounded-xl border border-border text-xs space-y-1">
                  <div className="text-[10px] font-bold uppercase text-primary">Suggested Tailored Summary</div>
                  <p className="text-foreground leading-relaxed">{summaryMeta.tailored_summary}</p>
                </div>
              )}
            </div>
          )}

          <div className="bg-muted/10 border border-border rounded-[2rem] p-6 min-h-[450px] space-y-6">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-32 text-center gap-4 text-primary">
                <motion.div
                  animate={{ rotate: 360 }}
                  transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}
                  className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full"
                />
                <p className="text-sm font-bold animate-pulse">Analyzing grammar, impact metrics &amp; JD alignment...</p>
              </div>
            ) : optimizedResults.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-28 text-center gap-4 text-muted-foreground">
                <Sparkles size={48} className="opacity-20 text-primary" />
                <div>
                  <p className="font-bold text-sm text-foreground">Ready to Alter &amp; Tailor</p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-[300px] mx-auto">
                    Load your PDF resume or edit bullets on the left, then click &quot;AI Optimize &amp; Tailor&quot;.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-5 max-h-[560px] overflow-y-auto pr-1">
                {optimizedResults.map((result, idx) => (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.04 }}
                    key={idx}
                    className="p-5 bg-white border border-border rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-3"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <span className="text-xs font-mono font-medium text-foreground leading-snug">
                        &quot;{result.original}&quot;
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${result.status === "strong"
                          ? "bg-green-50 text-green-700 border border-green-200"
                          : "bg-amber-50 text-amber-700 border border-amber-200"
                          }`}
                      >
                        {result.status.toUpperCase()}
                      </span>
                    </div>

                    <p className="text-xs text-muted-foreground leading-relaxed flex gap-2 items-start bg-muted/40 p-3 rounded-xl border border-border/50">
                      {result.status === "strong" ? (
                        <CheckCircle2 size={14} className="text-green-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <span>{result.reason}</span>
                    </p>

                    {result.suggestions && result.suggestions.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">
                          Click to Apply Rewrite
                        </p>
                        {result.suggestions.map((sug: string, sIdx: number) => (
                          <button
                            key={sIdx}
                            onClick={() => handleApplySuggestion(result.original, sug)}
                            className="w-full text-left p-3.5 bg-muted/20 hover:bg-primary/5 hover:border-primary/30 border border-border rounded-xl text-xs flex justify-between items-center gap-4 transition-all group"
                          >
                            <span className="text-foreground leading-relaxed group-hover:text-primary transition-colors">{sug}</span>
                            <ArrowRight size={14} className="text-muted-foreground group-hover:text-primary group-hover:translate-x-1 shrink-0 transition-all" />
                          </button>
                        ))}
                      </div>
                    )}
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
