"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { Check, ChevronDown, Loader2, Printer, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { captureEvent, resetAnalytics } from "@/lib/analytics";
import type { PaperSummary } from "@/lib/assignments";
import AssessmentRenderer, { type Section } from "@/components/output/AssessmentRenderer";
import AnswerKeyRenderer from "@/components/output/AnswerKeyRenderer";
import StudentHeader from "@/components/output/StudentHeader";
import type { AnswerKeyData, AnswerKeyStatus, MarksAudit } from "@/store/useAssessmentStore";
import { useSocketStore } from "@/store/useSocketStore";
import styles from "./foolscap.module.css";

const BYOK_STORAGE_KEY = "graphite_fallback_gemini_key";

type Profile = {
  name?: string | null;
  email?: string | null;
  image?: string | null;
  schoolName?: string | null;
  className?: string | null;
};
type Paper = PaperSummary;
type PrintMode = "paper" | "answer_key" | "both";
type LoadedPaper = {
  sections: Section[];
  title: string;
  totalMarks?: number;
  createdAt?: string;
  generationId?: string;
  answerKey?: AnswerKeyData | null;
  previousAnswerKey?: AnswerKeyData | null;
  currentAnswerKeyPromptVersion?: string;
  answerKeyStatus: AnswerKeyStatus;
  answerKeyCompletedCount?: number;
  answerKeyTotalQuestions?: number;
  marksAudit?: MarksAudit;
  printMode?: PrintMode;
};

const samples = [
  { subject: "Biology", level: "Class X", title: "Photosynthesis & Respiration", marks: 40, question: "Explain how guard cells regulate stomatal opening during daylight, and describe the role of chlorophyll in photosynthesis.", sketch: "6CO₂ + 6H₂O  →  C₆H₁₂O₆ + 6O₂", note: "Show the link between light and gas exchange." },
  { subject: "Mathematics", level: "Class IX", title: "Quadratic Expressions", marks: 30, question: "Factorise x² − 5x + 6, then explain how each factor determines an x-intercept on the graph.", sketch: "x² − 5x + 6 = (x − 2)(x − 3)", note: "Label both roots on your sketch." },
  { subject: "History", level: "Class XI", title: "The Industrial Revolution", marks: 40, question: "Compare two ways that mechanised production changed the working lives of people in nineteenth-century Britain.", sketch: "Factory production   →   Urban migration", note: "Use a specific example for each change." },
];

const paperDate = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

let supportsDisplayTransition: boolean | undefined;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (typeof window === "undefined" || !window.CSS?.supports?.("transition-behavior", "allow-discrete") || !document.body) {
    return false;
  }
  const probe = document.createElement("div");
  probe.style.cssText = "transition: display 1s allow-discrete !important; display: block;";
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = "none";
  supportsDisplayTransition = getComputedStyle(probe).display === "block";
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return typeof window !== "undefined" && Boolean(window.CSS?.supports?.("overlay", "auto")) && canTransitionDisplay();
}

export function Wordmark() {
  return <Link href="/" className={styles.wordmark} aria-label="Graphite home">graphite<span>.</span></Link>;
}

function Account({ user }: { user: Profile | null }) {
  const [imageFailed, setImageFailed] = useState(false);
  if (!user) return <Link href="/auth" className={styles.signIn}>Sign in</Link>;
  const label = user.name || user.email || "Your account";
  const initials = label.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  const photo = user.image?.startsWith("https://") && !imageFailed ? user.image : null;
  return (
    <details className={styles.account} onKeyDown={(event) => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus();
    }}>
      <summary aria-label={`Account for ${label}`}>
        {photo ? <img width="38" height="38" src={photo} alt="" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} /> : <span aria-hidden="true">{initials}</span>}
      </summary>
      <div className={styles.accountPanel}>
        <strong>{label}</strong>
        {user.email && user.email !== label && <span>{user.email}</span>}
        <button type="button" onClick={() => {
          captureEvent("sign_out_clicked");
          resetAnalytics();
          useSocketStore.getState().disconnect();
          void signOut({ callbackUrl: "/" });
        }}>Sign out</button>
      </div>
    </details>
  );
}

export function WritingDesk({ user, initialPapers }: { user: Profile | null; initialPapers?: Paper[] }) {
  const [selected, selectSample] = useState(0);
  const [replay, setReplay] = useState(0);
  const [annotations, setAnnotations] = useState(true);
  const [drawing, setDrawing] = useState(false);
  const [marks, setMarks] = useState<string[]>([]);
  const [printPaper, setPrintPaper] = useState<LoadedPaper | null>(null);
  const [isOpeningCreate, setIsOpeningCreate] = useState(false);
  const stroke = useRef(false);
  const sample = samples[selected];
  const createHref = user ? "/create" : "/auth?callbackUrl=%2Fcreate";

  useEffect(() => {
    const resetLoading = () => setIsOpeningCreate(false);
    window.addEventListener("pageshow", resetLoading);
    return () => window.removeEventListener("pageshow", resetLoading);
  }, []);

  function chooseSample(index: number) {
    selectSample(index);
    setMarks([]);
  }

  function mark(event: PointerEvent<SVGSVGElement>, start: boolean) {
    if (!drawing || (!start && !stroke.current)) return;
    if (start) {
      stroke.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width * 500).toFixed(1);
    const y = ((event.clientY - bounds.top) / bounds.height * 380).toFixed(1);
    setMarks(previous => start
      ? [...previous, `M${x},${y} l.1,.1`]
      : previous.map((path, index) => index === previous.length - 1 ? `${path} L${x},${y}` : path));
  }

  return (
    <div className={styles.desk} data-printing-paper={printPaper ? "true" : undefined}>
      <div className={styles.canvas} id="top">
        <header className={styles.header}>
          <div className={styles.topline}>
            <div className={styles.brand}><Wordmark /><span>A place for good questions.</span></div>
            <nav aria-label="Main navigation" className={styles.nav}>
              <a className={styles.current} href="#top">Writing Desk</a>
              <a href="#papers">Paper File</a>
              <Account user={user} />
            </nav>
          </div>
          <div className={styles.ledger}><span>AI QUESTION PAPER GENERATOR</span><span>Less prep. More teaching.</span></div>
        </header>
        <main>
          <section className={styles.hero} aria-labelledby="desk-heading">
            <div className={styles.heroCopy}>
              <p className={styles.kicker}>YOUR NEXT PAPER STARTS HERE</p>
              <h1 id="desk-heading">A topic in.<br /><span>A paper <em>out.</em></span></h1>
              <p className={styles.intro}>Turn any topic or chapter into a complete question paper, with sections, marks and an answer key. Edit it, then print.</p>
              <div className={styles.actions}>
                <Link
                  href={createHref}
                  prefetch
                  className={styles.primary}
                  data-loading={isOpeningCreate ? "true" : undefined}
                  aria-busy={isOpeningCreate || undefined}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                    if (isOpeningCreate) {
                      event.preventDefault();
                      return;
                    }
                    setIsOpeningCreate(true);
                  }}
                >
                  {isOpeningCreate ? (
                    <>
                      <span>Opening…</span>
                      <Loader2 size={16} strokeWidth={2.4} className={styles.btnSpinner} aria-hidden="true" />
                    </>
                  ) : (
                    <>
                      Generate a paper <span aria-hidden="true">+</span>
                    </>
                  )}
                </Link>
                <button type="button" className={styles.secondary} onClick={() => { captureEvent("demo_replayed"); setAnnotations(true); setReplay(value => value + 1); }}>Watch the demo</button>
              </div>
              <p className={styles.trustLine}>Free in early access · 2 papers a day · No card needed</p>
              <a className={styles.browse} href="#papers">{user ? "Open my papers" : "Log in to see your assignments"}</a>
              <div className={styles.subjects} role="group" aria-label="Sample subject">
                <span>Sample papers</span>
                {samples.map((item, index) => <button type="button" key={item.subject} aria-pressed={selected === index} onClick={() => chooseSample(index)}>{item.subject}</button>)}
              </div>
            </div>
            <div className={styles.stage}>
              <div className={styles.stack}>
                <article key={sample.subject} className={`${styles.sheet} ${styles.sheetSwap}`} aria-label={`Sample assessment, ${sample.subject}`}>
                  <div className={styles.holes} aria-hidden="true" />
                  <header className={styles.sheetHeader}><span>GRAPHITE / ASSESSMENT</span><span>1 HOUR &nbsp; · &nbsp; {sample.marks} MARKS</span></header>
                  <p className={styles.kicker}>{sample.subject} · {sample.level}</p>
                  <h2>{sample.title}</h2>
                  <div className={styles.sheetMeta}><span>Section A — Structured Questions</span><span>Answer in ink</span></div>
                  <p className={styles.sheetQuestion}>{sample.question}</p>
                  <div className={styles.work}>
                    <p>{sample.sketch}</p>
                    {annotations && <div key={replay} className={styles.annotation}><span aria-hidden="true">✓</span>{sample.note}</div>}
                  </div>
                  <div className={styles.sheetFooter}><span>Graphite Ruled Sheet</span><span className={styles.stamp}>READY TO PRINT</span></div>
                  <svg className={styles.drawing} data-active={drawing} viewBox="0 0 500 380" preserveAspectRatio="none" aria-hidden="true"
                    onPointerDown={event => mark(event, true)} onPointerMove={event => mark(event, false)}
                    onPointerUp={() => { stroke.current = false; }} onPointerCancel={() => { stroke.current = false; }}>
                    {marks.map((path, index) => <path key={index} d={path} fill="none" stroke="#cc2928" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />)}
                  </svg>
                </article>
                <span className={styles.clip} aria-hidden="true" />
                <span className={styles.pencil} key={replay} aria-hidden="true" />
              </div>
              <div className={styles.demoControls}>
                <button type="button" aria-pressed={drawing} onClick={() => setDrawing(value => !value)}>Draw on paper</button>
                <button type="button" aria-pressed={annotations} onClick={() => setAnnotations(value => !value)}>Sample annotations</button>
                <button type="button" disabled={!marks.length} onClick={() => setMarks([])}>Erase marks</button>
              </div>
            </div>
          </section>
          <div className={styles.tear} aria-hidden="true" />
          <PaperFile signedIn={!!user} user={user} createHref={createHref} initialPapers={initialPapers} onPrintPaperChange={setPrintPaper} />
        </main>
      </div>
      <footer className={styles.footer}><Wordmark /><a href="#top">Back to Writing Desk</a></footer>
      {printPaper && (
        <div className={styles.printSheet}>
          {(printPaper.printMode !== "answer_key") && (
            <>
              <StudentHeader
                totalMarks={printPaper.marksAudit?.actualTotalMarks ?? printPaper.totalMarks}
                schoolName={user?.schoolName || undefined}
                className={user?.className || undefined}
                assignmentTitle={printPaper.title}
              />
              <div className="mt-6">
                <AssessmentRenderer data={printPaper.sections} />
              </div>
            </>
          )}
          {(printPaper.printMode === "answer_key" || printPaper.printMode === "both") && printPaper.answerKey && (
            <div className={printPaper.printMode === "both" ? styles.printPageBreak : undefined}>
              <div className="mb-4 text-center">
                <h1 className="text-xl font-bold text-[#202020]">{printPaper.title}</h1>
                <p className="text-sm text-[#525252]">
                  Maximum Marks: {printPaper.marksAudit?.actualTotalMarks ?? printPaper.totalMarks ?? "—"}
                </p>
              </div>
              <AnswerKeyRenderer sections={printPaper.sections} answerKey={printPaper.answerKey} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

async function fetchPapers(signal: AbortSignal): Promise<Paper[]> {
  try {
    const response = await apiFetch("/api/assignments", { signal });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data)) return data;
    }
  } catch (err) {
    if (signal.aborted) throw err;
  }

  const fallback = await fetch("/api/assignments/list", { cache: "no-store", signal });
  if (!fallback.ok) throw new Error("Could not load papers");
  const data = await fallback.json();
  if (!Array.isArray(data)) throw new Error("Invalid paper list");
  return data;
}

function computeClientMarksAudit(sections: Section[], requestedTotal?: number): MarksAudit {
  const sectionTotals = sections.map(section =>
    Math.round(
      (section.questions ?? []).reduce((sum, q) => sum + (typeof q?.marks === "number" && Number.isFinite(q.marks) ? q.marks : 0), 0) * 100,
    ) / 100,
  );
  const actualTotalMarks = Math.round(sectionTotals.reduce((sum, t) => sum + t, 0) * 100) / 100;
  const requestedTotalMarks = typeof requestedTotal === "number" && Number.isFinite(requestedTotal)
    ? Math.round(requestedTotal * 100) / 100
    : actualTotalMarks;
  const difference = Math.round((actualTotalMarks - requestedTotalMarks) * 100) / 100;
  return {
    actualTotalMarks,
    requestedTotalMarks,
    sectionTotals,
    isMismatch: typeof requestedTotal === "number" && Number.isFinite(requestedTotal) ? Math.abs(difference) > 1e-6 : false,
    difference,
  };
}

async function fetchPaperResult(paper: Paper, signal: AbortSignal): Promise<LoadedPaper> {
  let response: Response | null = null;
  try {
    response = await apiFetch(`/api/assignments/${paper._id}/result`, { signal });
  } catch (err) {
    if (signal.aborted) throw err;
  }

  if (!response || (!response.ok && response.status >= 500)) {
    response = await fetch(`/api/assignments/local/${paper._id}/result`, { cache: "no-store", signal });
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || data.message || "Could not open this assignment.");
  }

  const rawContent = data.content ?? data;
  const sections: Section[] = Array.isArray(rawContent) ? rawContent : rawContent?.sections ?? [];
  const answerKey: AnswerKeyData | null = data.answerKey ?? null;
  const previousAnswerKey: AnswerKeyData | null = data.previousAnswerKey ?? null;
  const currentAnswerKeyPromptVersion: string | undefined = data.currentAnswerKeyPromptVersion;
  const answerKeyStatus: AnswerKeyStatus = answerKey?.status ?? data.assignment?.answerKeyStatus ?? "not_requested";
  const requestedMarks = data.assignment?.totalMarks ?? paper.totalMarks;
  const marksAudit: MarksAudit = data.marksAudit ?? computeClientMarksAudit(sections, requestedMarks);
  return {
    sections,
    title: data.assignment?.title || paper.title,
    totalMarks: requestedMarks,
    createdAt: data.assignment?.createdAt ?? paper.createdAt,
    generationId: data.assignment?.generationId,
    answerKey,
    previousAnswerKey,
    currentAnswerKeyPromptVersion,
    answerKeyStatus,
    answerKeyCompletedCount: answerKey?.completedCount ?? data.assignment?.answerKeyCompletedCount,
    answerKeyTotalQuestions: answerKey?.totalQuestions ?? data.assignment?.answerKeyTotalQuestions,
    marksAudit,
  };
}

function formatAnswerKeyBadge(paper: { answerKeyStatus?: AnswerKeyStatus; answerKeyCompletedCount?: number; answerKeyTotalQuestions?: number }): string | null {
  switch (paper.answerKeyStatus) {
    case "completed":
      return "Answer key ready";
    case "pending":
    case "processing":
      return paper.answerKeyTotalQuestions
        ? `Drafting answer key (${paper.answerKeyCompletedCount ?? 0}/${paper.answerKeyTotalQuestions})`
        : "Drafting answer key…";
    case "partial":
      return paper.answerKeyTotalQuestions
        ? `Answer key partial (${paper.answerKeyCompletedCount ?? 0}/${paper.answerKeyTotalQuestions})`
        : "Answer key partial";
    case "failed":
      return "Answer key failed";
    default:
      return null;
  }
}

const PRINT_MODE_OPTIONS: Array<{ value: PrintMode; label: string; hint: string }> = [
  { value: "paper", label: "Paper", hint: "Questions only" },
  { value: "answer_key", label: "Answer Key", hint: "Solutions only" },
  { value: "both", label: "Both", hint: "Paper + key" },
];

function PrintModeDropdown({ value, onChange }: { value: PrintMode; onChange: (mode: PrintMode) => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeOption = PRINT_MODE_OPTIONS.find(opt => opt.value === value) ?? PRINT_MODE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  const moveFocus = (nextIndex: number) => {
    const count = PRINT_MODE_OPTIONS.length;
    const wrapped = (nextIndex + count) % count;
    optionRefs.current[wrapped]?.focus();
  };

  return (
    <div ref={wrapRef} className={styles.agedDropdown}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.agedDropdownTrigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Print mode: ${activeOption.label}`}
        onClick={() => setOpen(prev => !prev)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            const currentIdx = Math.max(0, PRINT_MODE_OPTIONS.findIndex(opt => opt.value === value));
            requestAnimationFrame(() => moveFocus(currentIdx));
          }
        }}
      >
        <span>{activeOption.label}</span>
        <ChevronDown
          size={13}
          strokeWidth={2.4}
          aria-hidden="true"
          className={styles.agedDropdownChevron}
          data-open={open ? "true" : "false"}
        />
      </button>

      {open && (
        <div role="listbox" aria-label="Print mode" className={styles.agedDropdownMenu}>
          {PRINT_MODE_OPTIONS.map((option, idx) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                ref={el => { optionRefs.current[idx] = el; }}
                type="button"
                role="option"
                aria-selected={selected}
                className={styles.agedDropdownOption}
                data-selected={selected ? "true" : "false"}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    moveFocus(idx + 1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    moveFocus(idx - 1);
                  } else if (event.key === "Home") {
                    event.preventDefault();
                    moveFocus(0);
                  } else if (event.key === "End") {
                    event.preventDefault();
                    moveFocus(PRINT_MODE_OPTIONS.length - 1);
                  }
                }}
              >
                <span className={styles.agedDropdownCheck} aria-hidden="true">
                  {selected ? <Check size={13} strokeWidth={2.6} /> : null}
                </span>
                <span className={styles.agedDropdownText}>
                  <strong>{option.label}</strong>
                  <span>{option.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SlidingPaperTabs({
  activeTab,
  answerKeyLabel,
  onChange,
}: {
  activeTab: "paper" | "answer_key";
  answerKeyLabel: string;
  onChange: (next: "paper" | "answer_key") => void;
}) {
  const paperTabRef = useRef<HTMLButtonElement>(null);
  const answerTabRef = useRef<HTMLButtonElement>(null);
  const [indicator, setIndicator] = useState<{ x: number; w: number; ready: boolean }>({ x: 0, w: 0, ready: false });

  useEffect(() => {
    const update = () => {
      const target = activeTab === "answer_key" ? answerTabRef.current : paperTabRef.current;
      if (!target) return;
      setIndicator({ x: target.offsetLeft, w: target.offsetWidth, ready: true });
    };
    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (paperTabRef.current) observer?.observe(paperTabRef.current);
    if (answerTabRef.current) observer?.observe(answerTabRef.current);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [activeTab, answerKeyLabel]);

  return (
    <div className={styles.agedTabs} role="tablist" aria-label="Paper view">
      <span
        className={styles.agedTabIndicator}
        aria-hidden="true"
        data-ready={indicator.ready ? "true" : "false"}
        style={{ transform: `translateX(${indicator.x}px)`, width: `${indicator.w}px` }}
      />
      <button
        ref={paperTabRef}
        type="button"
        role="tab"
        aria-selected={activeTab === "paper"}
        className={styles.agedTab}
        onClick={() => onChange("paper")}
      >
        Paper
      </button>
      <button
        ref={answerTabRef}
        type="button"
        role="tab"
        aria-selected={activeTab === "answer_key"}
        className={styles.agedTab}
        onClick={() => onChange("answer_key")}
      >
        {answerKeyLabel}
      </button>
    </div>
  );
}

function PaperFile({ signedIn, user, createHref, initialPapers, onPrintPaperChange }: {
  signedIn: boolean; user: Profile | null; createHref: string; initialPapers?: Paper[]; onPrintPaperChange: (paper: LoadedPaper | null) => void;
}) {
  const { socket, connect } = useSocketStore();
  const [papers, setPapers] = useState<Paper[]>(() => initialPapers ?? []);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All papers");
  const [state, setState] = useState<"loading" | "ready" | "error">(() =>
    !signedIn || initialPapers !== undefined ? "ready" : "loading"
  );
  const [loadCount, setLoadCount] = useState(0);
  const [paperId, setPaperId] = useState("");
  const [openedPaper, setOpenedPaper] = useState<Paper | null>(null);
  const [modalStatus, setModalStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalView, setModalView] = useState<"paper" | "answer_key">("paper");
  const [viewAnimated, setViewAnimated] = useState(false);
  const agedScrollRef = useRef<HTMLDivElement>(null);
  const [printMode, setPrintMode] = useState<PrintMode>("paper");
  const [answerKeyBusy, setAnswerKeyBusy] = useState(false);
  const [answerKeyNotice, setAnswerKeyNotice] = useState<string | null>(null);
  const [promptMismatch, setPromptMismatch] = useState<{ storedVersion: string; currentVersion: string } | null>(null);
  const [loadedPapers, setLoadedPapers] = useState<Record<string, LoadedPaper>>({});
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const pressedOutsideRef = useRef(false);
  const printingRef = useRef(false);
  const autoOpenedRef = useRef(false);
  const search = query.trim().toLowerCase();
  const matchingPapers = papers.filter(paper => {
    const status = paper.status ?? "completed";
    return paper.title.toLowerCase().includes(search) &&
      (filter === "All papers" || status === "completed");
  });
  const active = matchingPapers.find(paper => paper._id === paperId) || matchingPapers[0];

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    fetchPapers(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then(data => {
        if (!controller.signal.aborted) {
          setPapers(data);
          setState("ready");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && initialPapers === undefined) setState("error");
      });
    return () => controller.abort();
  }, [signedIn, loadCount, initialPapers]);

  useEffect(() => {
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, []);

  const openPaper = async (paper: Paper) => {
    fetchAbortRef.current?.abort();
    setOpenedPaper(paper);
    setModalError(null);
    setModalView("paper");
    setViewAnimated(false);
    setPrintMode("paper");
    setAnswerKeyNotice(null);
    setPromptMismatch(null);
    captureEvent("paper_opened", { paper_id: paper._id, status: paper.status ?? "completed" });

    const dialog = dialogRef.current;
    if (dialog) {
      dialog.removeAttribute("data-closing");
      if (!dialog.open) {
        dialog.showModal();
      }
    }

    if (loadedPapers[paper._id]) {
      setModalStatus("ready");
      return;
    }

    setModalStatus("loading");
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    try {
      const result = await fetchPaperResult(
        paper,
        AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      );
      if (controller.signal.aborted) return;
      setLoadedPapers(prev => ({ ...prev, [paper._id]: result }));
      setModalStatus("ready");
    } catch (err: any) {
      if (controller.signal.aborted) return;
      setModalError(err?.message || "Could not open this assignment.");
      setModalStatus("error");
    }
  };

  const closePaper = async () => {
    printingRef.current = false;
    fetchAbortRef.current?.abort();
    const dialog = dialogRef.current;
    if (!dialog?.open) return;

    if (!supportsTopLayerExit()) {
      dialog.setAttribute("data-closing", "");
      const animations = dialog.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((resolve) => setTimeout(resolve, 600)),
        ]);
      }
      if (!dialog.hasAttribute("data-closing")) return;
      dialog.removeAttribute("data-closing");
    }

    if (dialog.open) dialog.close();
  };

  const handleDialogCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => {
    if (!supportsTopLayerExit()) {
      event.preventDefault();
      void closePaper();
    }
  };

  const handleDialogClose = () => {
    if (printingRef.current) return;
    dialogRef.current?.removeAttribute("data-closing");
    fetchAbortRef.current?.abort();
    setOpenedPaper(null);
    setModalStatus("idle");
    setModalError(null);
    setModalView("paper");
    setViewAnimated(false);
    setAnswerKeyNotice(null);
    setPromptMismatch(null);
  };

  const refreshPaperResult = async (paper: Paper, signal?: AbortSignal) => {
    const result = await fetchPaperResult(
      paper,
      signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    );
    if (signal?.aborted) return;
    setLoadedPapers(prev => ({ ...prev, [paper._id]: result }));
    setPapers(prev => prev.map(p => p._id === paper._id ? {
      ...p,
      answerKeyStatus: result.answerKeyStatus,
      answerKeyCompletedCount: result.answerKeyCompletedCount,
      answerKeyTotalQuestions: result.answerKeyTotalQuestions,
    } : p));
  };

  const handleTriggerAnswerKey = async (forceRegenerate = false) => {
    if (!openedPaper || answerKeyBusy) return;
    setAnswerKeyBusy(true);
    setAnswerKeyNotice(null);
    setPromptMismatch(null);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      try {
        const savedKey = window.localStorage.getItem(BYOK_STORAGE_KEY)?.trim();
        if (savedKey) headers["x-gemini-api-key"] = savedKey;
      } catch {
        // Ignore restricted storage access errors.
      }
      const response = await apiFetch(`/api/assignments/${openedPaper._id}/answer-key`, {
        method: "POST",
        headers,
        body: JSON.stringify({ forceRegenerate }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 409 && body.code === "PROMPT_VERSION_MISMATCH") {
        setPromptMismatch({ storedVersion: body.storedVersion, currentVersion: body.currentVersion });
        return;
      }
      if (!response.ok && response.status !== 202) {
        setAnswerKeyNotice(body.error || "Could not start answer key generation.");
        return;
      }
      if (response.status === 200 && body.status === "completed") {
        await refreshPaperResult(openedPaper);
        setModalView("answer_key");
        return;
      }
      setLoadedPapers(prev => {
        const existing = prev[openedPaper._id];
        if (!existing) return prev;
        return {
          ...prev,
          [openedPaper._id]: {
            ...existing,
            answerKeyStatus: "pending",
            answerKeyTotalQuestions: body.totalQuestions ?? existing.answerKeyTotalQuestions,
          },
        };
      });
      setPapers(prev => prev.map(p => p._id === openedPaper._id ? { ...p, answerKeyStatus: "pending" } : p));
      setModalView("answer_key");
      connect();
    } catch {
      setAnswerKeyNotice("Network error while starting answer key generation.");
    } finally {
      setAnswerKeyBusy(false);
    }
  };

  const switchModalView = (next: "paper" | "answer_key") => {
    if (next === modalView) return;
    setViewAnimated(true);
    setModalView(next);
    if (agedScrollRef.current) {
      agedScrollRef.current.scrollTop = 0;
    }
  };

  const handlePrint = (modeOverride?: PrintMode) => {
    const chosenMode = modeOverride ?? printMode;
    setPrintMode(chosenMode);
    if (openedPaper && openedResult) {
      onPrintPaperChange({ ...openedResult, answerKey: displayAnswerKey ?? null, printMode: chosenMode });
    }
    const dialog = dialogRef.current;
    if (!dialog) {
      window.print();
      return;
    }
    printingRef.current = true;
    captureEvent("paper_printed", {
      paper_id: openedPaper?._id,
      total_marks: openedResult?.totalMarks ?? openedPaper?.totalMarks,
      print_mode: chosenMode,
    });
    if (dialog.open) dialog.close();
    const restore = () => {
      window.removeEventListener("afterprint", restore);
      if (printingRef.current) {
        printingRef.current = false;
        if (dialog.isConnected && !dialog.open) {
          dialog.showModal();
        }
      }
    };
    window.addEventListener("afterprint", restore, { once: true });
    requestAnimationFrame(() => {
      window.print();
      setTimeout(restore, 0);
    });
  };

  const isOutsideDialog = (event: PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };

  const handleDialogPointerDown = (event: PointerEvent<HTMLDialogElement>) => {
    if ("closedBy" in HTMLDialogElement.prototype) return;
    pressedOutsideRef.current = isOutsideDialog(event, event.currentTarget);
  };

  const handleDialogPointerUp = (event: PointerEvent<HTMLDialogElement>) => {
    if ("closedBy" in HTMLDialogElement.prototype) return;
    if (pressedOutsideRef.current && isOutsideDialog(event, event.currentTarget)) {
      void closePaper();
    }
    pressedOutsideRef.current = false;
  };

  const openedResult = openedPaper ? loadedPapers[openedPaper._id] : undefined;
  const activeAnswerKeyStatus: AnswerKeyStatus = openedResult?.answerKeyStatus ?? openedPaper?.answerKeyStatus ?? "not_requested";
  const answerKeyInFlight = activeAnswerKeyStatus === "pending" || activeAnswerKeyStatus === "processing";
  const hasAnswerKeySection = Boolean(openedResult?.answerKey) || Boolean(openedResult?.previousAnswerKey) || activeAnswerKeyStatus !== "not_requested";
  // Keep the previous complete key readable and printable for the entire time
  // a replacement is pending, processing, partial, or failed — switching only
  // once the replacement reaches status === "completed".
  const showingPreviousBackup = Boolean(
    openedResult?.previousAnswerKey &&
    openedResult?.answerKey?.status !== "completed",
  );
  const displayAnswerKey = showingPreviousBackup
    ? openedResult!.previousAnswerKey!
    : openedResult?.answerKey;
  const detectedPromptMismatch =
    !answerKeyInFlight &&
    openedResult?.answerKey?.promptVersion &&
    openedResult?.currentAnswerKeyPromptVersion &&
    openedResult.answerKey.promptVersion !== openedResult.currentAnswerKeyPromptVersion
      ? {
          storedVersion: openedResult.answerKey.promptVersion,
          currentVersion: openedResult.currentAnswerKeyPromptVersion,
        }
      : null;
  const activePromptMismatch = promptMismatch ?? detectedPromptMismatch;

  useEffect(() => {
    onPrintPaperChange(
      modalStatus === "ready" && openedResult
        ? { ...openedResult, answerKey: displayAnswerKey ?? null, printMode }
        : null,
    );
  }, [modalStatus, openedResult, displayAnswerKey, printMode, onPrintPaperChange]);

  useEffect(() => {
    if (!openedPaper || !answerKeyInFlight || modalStatus !== "ready") return;
    connect();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const handleSocketUpdate = (payload: { assignmentId?: string; generationId?: string }) => {
      if (payload.assignmentId !== openedPaper._id) return;
      if (openedResult?.generationId && payload.generationId && payload.generationId !== openedResult.generationId) return;
      void refreshPaperResult(openedPaper, controller.signal).catch(() => {});
    };

    socket?.on("answer-key:updated", handleSocketUpdate);

    const poll = async () => {
      try {
        await refreshPaperResult(openedPaper, controller.signal);
      } catch {
        // Polling failure must not disrupt the opened question paper.
      } finally {
        if (!cancelled) timer = setTimeout(poll, 4000);
      }
    };
    timer = setTimeout(poll, 4000);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
      socket?.off("answer-key:updated", handleSocketUpdate);
    };
  }, [openedPaper?._id, answerKeyInFlight, modalStatus, socket, connect, openedResult?.generationId]);

  useEffect(() => {
    if (!signedIn || autoOpenedRef.current) return;
    const targetId = new URLSearchParams(window.location.search).get("paper");
    if (!targetId) return;
    autoOpenedRef.current = true;
    setPaperId(targetId);
    const match = papers.find(paper => paper._id === targetId) ?? {
      _id: targetId,
      title: "Assessment Paper",
      status: "completed" as const,
    };
    void openPaper(match);
    window.history.replaceState(null, "", "/#papers");
  }, [signedIn, papers]);

  return (
    <section id="papers" className={styles.archive} aria-labelledby="paper-file-title">
      <div className={styles.archiveInner}>
        <header className={styles.archiveHead}>
          <h2 id="paper-file-title">Paper File<span>.</span></h2>
          {signedIn && (
            <input type="search" aria-label="Find a paper" placeholder="Find a paper…" value={query} onChange={event => setQuery(event.target.value)} />
          )}
        </header>
        <div className={styles.file}>
          <div className={styles.fileTabs}>
            {signedIn ? ["All papers", "Completed"].map(item =>
              <button key={item} type="button" aria-pressed={item === filter} onClick={() => { setFilter(item); captureEvent("paper_filter_changed", { filter: item }); }}>{item}</button>,
            ) : <strong>Your assignments</strong>}
          </div>
          {!signedIn ? (
            <div className={styles.fileMessage} role="status">
              Log in to see your assignments.
              <Link href="/auth?callbackUrl=%2F%23papers">Log in</Link>
            </div>
          ) : state !== "ready" ? <div className={styles.fileMessage} role="status">
            {state === "loading" ? "Loading your papers…" : <>Your papers couldn’t be loaded. <button type="button" onClick={() => { setState("loading"); setLoadCount(count => count + 1); }}>Try again</button></>}
          </div> : (
            <div className={styles.fileGrid}>
              <div className={styles.fileRows}>
                <div className={styles.fileHeading}><span>Assessment</span><span>Created</span></div>
                {matchingPapers.map(paper => (
                  <button type="button" key={paper._id} aria-pressed={active?._id === paper._id} onClick={() => setPaperId(paper._id)}>
                    <strong>{paper.title}</strong><span>{paper.createdAt ? paperDate.format(new Date(paper.createdAt)) : "—"}</span>
                  </button>
                ))}
                {!matchingPapers.length && <div className={styles.fileMessage}>
                  {query ? "No papers match that search." : filter !== "All papers" ? "No papers in this category." : "Your file is empty."}
                  {!query && filter === "All papers" && <Link href={createHref}>Create your first assessment</Link>}
                </div>}
              </div>
              <div className={styles.filePreview}>
                {active ? (
                  <article key={active._id} className={styles.previewSwap}><p>{active.status === "failed" ? "Generation failed" : (active.status === "pending" || active.status === "processing") ? "In progress" : "Completed"}</p>
                    <h3>{active.title}</h3>
                    {(active.totalQuestions !== undefined || active.totalMarks !== undefined) && (
                      <p>{active.totalQuestions ?? 0} questions · {active.totalMarks ?? 0} marks</p>
                    )}
                    {formatAnswerKeyBadge(active) && (
                      <p className={styles.previewAnswerBadge} data-status={active.answerKeyStatus}>
                        {formatAnswerKeyBadge(active)}
                      </p>
                    )}
                    {(active.status === "completed" || active.status === "failed" || !active.status) && (
                      <button type="button" className={styles.secondary} onClick={() => void openPaper(active)}>
                        Open paper
                      </button>
                    )}
                  </article>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>

      <dialog
        ref={dialogRef}
        closedby="any"
        aria-labelledby="paper-modal-title"
        className={styles.paperDialog}
        onCancel={handleDialogCancel}
        onClose={handleDialogClose}
        onPointerDown={handleDialogPointerDown}
        onPointerUp={handleDialogPointerUp}
      >
        <div className={styles.paperShadowWrap}>
          <article className={styles.agedShell}>
            <header className={styles.agedToolbar}>
              <div className={styles.agedToolbarLeft}>
                <span className={styles.agedBadge}>GRAPHITE · ARCHIVE PAPER</span>
                {modalStatus === "ready" && openedResult && hasAnswerKeySection && (
                  <SlidingPaperTabs
                    activeTab={modalView}
                    answerKeyLabel={
                      answerKeyInFlight
                        ? `Answer Key (${openedResult.answerKeyCompletedCount ?? 0}/${openedResult.answerKeyTotalQuestions ?? openedResult.sections.reduce((s, sec) => s + (sec.questions?.length ?? 0), 0)})`
                        : "Answer Key"
                    }
                    onChange={switchModalView}
                  />
                )}
              </div>
              <div className={styles.agedToolbarActions}>
                {modalStatus === "ready" && openedResult && activeAnswerKeyStatus === "not_requested" && (
                  <button
                    type="button"
                    className={styles.agedBtn}
                    disabled={answerKeyBusy}
                    onClick={() => void handleTriggerAnswerKey(false)}
                  >
                    {answerKeyBusy ? <Loader2 size={13} className={styles.btnSpinner} aria-hidden="true" /> : null}
                    <span>{answerKeyBusy ? "Starting…" : "Generate Answer Key"}</span>
                  </button>
                )}
                {modalStatus === "ready" && openedResult && (activeAnswerKeyStatus === "partial" || activeAnswerKeyStatus === "failed") && (
                  <button
                    type="button"
                    className={styles.agedBtn}
                    disabled={answerKeyBusy}
                    onClick={() => void handleTriggerAnswerKey(false)}
                  >
                    {answerKeyBusy ? <Loader2 size={13} className={styles.btnSpinner} aria-hidden="true" /> : null}
                    <span>Retry failed</span>
                  </button>
                )}
                {modalStatus === "ready" && openedResult && (
                  displayAnswerKey && displayAnswerKey.completedCount > 0 ? (
                    <div className={styles.agedPrintGroup}>
                      <PrintModeDropdown value={printMode} onChange={setPrintMode} />
                      <button type="button" className={styles.agedBtn} onClick={() => handlePrint()} aria-label="Print selected document" title="Print">
                        <Printer size={14} strokeWidth={2.2} aria-hidden="true" />
                        <span>Print</span>
                      </button>
                    </div>
                  ) : (
                    <button type="button" className={styles.agedBtn} onClick={() => handlePrint("paper")} aria-label="Print paper" title="Print paper">
                      <Printer size={14} strokeWidth={2.2} aria-hidden="true" />
                      <span>Print</span>
                    </button>
                  )
                )}
                <button type="button" className={styles.agedClose} onClick={() => void closePaper()} aria-label="Close paper" title="Close (Esc)" autoFocus>
                  <X size={14} strokeWidth={2.5} aria-hidden="true" />
                  <span>Close</span>
                </button>
              </div>
            </header>

            <div ref={agedScrollRef} className={styles.agedScroll}>
              <div className={styles.agedHead}>
                <p className={styles.agedSchool}>{user?.schoolName || "The Assessment Desk"}</p>
                <h1 id="paper-modal-title" className={styles.agedTitle}>
                  {openedResult?.title || openedPaper?.title || "Assessment Paper"}
                </h1>
                <div className={styles.agedMetaRow}>
                  <span>{user?.className ? `Class: ${user.className}` : "Assessment Sheet"}</span>
                  <span>
                    {(openedResult?.createdAt || openedPaper?.createdAt)
                      ? paperDate.format(new Date((openedResult?.createdAt || openedPaper?.createdAt)!))
                      : "Dated Copy"}
                  </span>
                  <span>
                    Maximum Marks: {openedResult?.marksAudit?.actualTotalMarks ?? openedResult?.totalMarks ?? openedPaper?.totalMarks ?? "—"}
                  </span>
                </div>
              </div>

              {modalStatus === "ready" && openedResult?.marksAudit?.isMismatch && (
                <div className={styles.agedNotice} role="status">
                  <p>
                    Marks mismatch detected: saved questions total <strong>{openedResult.marksAudit.actualTotalMarks}</strong> marks, while the requested total was <strong>{openedResult.marksAudit.requestedTotalMarks}</strong> marks. Saved archived marks have not been modified.
                  </p>
                </div>
              )}

              {modalStatus === "loading" && (
                <p className={styles.agedStatusNote} role="status">
                  Pulling paper from the file…
                </p>
              )}

              {modalStatus === "error" && (
                <div className={styles.agedError} role="alert">
                  <p>{modalError || "Could not open this assignment."}</p>
                  {openedPaper && (
                    <button type="button" className={styles.agedBtn} onClick={() => void openPaper(openedPaper)}>
                      Try again
                    </button>
                  )}
                </div>
              )}

              {answerKeyNotice && (
                <div className={styles.agedNotice} role="status">
                  <p>{answerKeyNotice}</p>
                </div>
              )}

              {modalStatus === "ready" && showingPreviousBackup && (
                <div className={styles.agedNotice} role="status">
                  <p>
                    Showing your previous complete answer key (v{openedResult?.previousAnswerKey?.promptVersion}) while replacement v{openedResult?.answerKey?.promptVersion} is {openedResult?.answerKey?.status} ({openedResult?.answerKey?.completedCount ?? 0}/{openedResult?.answerKey?.totalQuestions ?? 0} drafted). It will switch automatically once the replacement completes.
                  </p>
                </div>
              )}

              {activePromptMismatch && (
                <div className={styles.agedNotice} role="status">
                  <p>
                    This answer key was generated with prompt v{activePromptMismatch.storedVersion} (current: v{activePromptMismatch.currentVersion}). Your existing key stays readable until regeneration finishes.
                  </p>
                  <button
                    type="button"
                    className={styles.agedBtn}
                    disabled={answerKeyBusy}
                    onClick={() => void handleTriggerAnswerKey(true)}
                  >
                    {answerKeyBusy ? <Loader2 size={13} className={styles.btnSpinner} aria-hidden="true" /> : null}
                    <span>{answerKeyBusy ? "Starting…" : "Regenerate answer key"}</span>
                  </button>
                </div>
              )}

              {modalStatus === "ready" && openedResult && (
                openedResult.sections.length > 0 ? (
                  <div
                    key={modalView}
                    role="tabpanel"
                    aria-label={modalView === "answer_key" ? "Answer Key" : "Question Paper"}
                    className={
                      viewAnimated
                        ? (modalView === "answer_key" ? styles.agedPaneFromRight : styles.agedPaneFromLeft)
                        : undefined
                    }
                  >
                    {modalView === "answer_key" ? (
                      <AnswerKeyRenderer
                        sections={openedResult.sections}
                        answerKey={displayAnswerKey}
                        variant="vintage"
                      />
                    ) : (
                      <AssessmentRenderer data={openedResult.sections} variant="vintage" />
                    )}
                  </div>
                ) : (
                  <p className={styles.agedStatusNote}>No questions found in this paper.</p>
                )
              )}
            </div>
          </article>
        </div>
      </dialog>
    </section>
  );
}
