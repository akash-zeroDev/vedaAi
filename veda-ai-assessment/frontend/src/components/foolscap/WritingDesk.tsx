"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { Loader2, Printer, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { captureEvent, resetAnalytics } from "@/lib/analytics";
import type { PaperSummary } from "@/lib/assignments";
import AssessmentRenderer, { type Section } from "@/components/output/AssessmentRenderer";
import StudentHeader from "@/components/output/StudentHeader";
import { useSocketStore } from "@/store/useSocketStore";
import styles from "./foolscap.module.css";

type Profile = {
  name?: string | null;
  email?: string | null;
  image?: string | null;
  schoolName?: string | null;
  className?: string | null;
};
type Paper = PaperSummary;
type LoadedPaper = {
  sections: Section[];
  title: string;
  totalMarks?: number;
  createdAt?: string;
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
          <StudentHeader
            totalMarks={printPaper.totalMarks}
            schoolName={user?.schoolName || undefined}
            className={user?.className || undefined}
            assignmentTitle={printPaper.title}
          />
          <div className="mt-6">
            <AssessmentRenderer data={printPaper.sections} />
          </div>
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
  return {
    sections,
    title: data.assignment?.title || paper.title,
    totalMarks: data.assignment?.totalMarks ?? paper.totalMarks,
    createdAt: data.assignment?.createdAt ?? paper.createdAt,
  };
}

function PaperFile({ signedIn, user, createHref, initialPapers, onPrintPaperChange }: {
  signedIn: boolean; user: Profile | null; createHref: string; initialPapers?: Paper[]; onPrintPaperChange: (paper: LoadedPaper | null) => void;
}) {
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
  };

  const handlePrint = () => {
    const dialog = dialogRef.current;
    if (!dialog) {
      window.print();
      return;
    }
    printingRef.current = true;
    captureEvent("paper_printed", {
      paper_id: openedPaper?._id,
      total_marks: openedResult?.totalMarks ?? openedPaper?.totalMarks,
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

  useEffect(() => {
    onPrintPaperChange(modalStatus === "ready" && openedResult ? openedResult : null);
  }, [modalStatus, openedResult, onPrintPaperChange]);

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
              <span className={styles.agedBadge}>GRAPHITE · ARCHIVE PAPER</span>
              <div className={styles.agedToolbarActions}>
                {modalStatus === "ready" && openedResult && (
                  <button type="button" className={styles.agedBtn} onClick={handlePrint} aria-label="Print paper" title="Print paper">
                    <Printer size={14} strokeWidth={2.2} aria-hidden="true" />
                    <span>Print</span>
                  </button>
                )}
                <button type="button" className={styles.agedClose} onClick={() => void closePaper()} aria-label="Close paper" title="Close (Esc)" autoFocus>
                  <X size={14} strokeWidth={2.5} aria-hidden="true" />
                  <span>Close</span>
                </button>
              </div>
            </header>

            <div className={styles.agedScroll}>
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
                    Maximum Marks: {openedResult?.totalMarks ?? openedPaper?.totalMarks ?? "—"}
                  </span>
                </div>
              </div>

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

              {modalStatus === "ready" && openedResult && (
                openedResult.sections.length > 0 ? (
                  <AssessmentRenderer data={openedResult.sections} variant="vintage" />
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
