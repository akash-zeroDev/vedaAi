"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import type { PaperSummary } from "@/lib/assignments";
import { useSocketStore } from "@/store/useSocketStore";
import styles from "./foolscap.module.css";

type Profile = { name?: string | null; email?: string | null; image?: string | null };
type Paper = PaperSummary;

const samples = [
  { subject: "Biology", level: "Class X", title: "Photosynthesis & Respiration", marks: 40, question: "Explain how guard cells regulate stomatal opening during daylight, and describe the role of chlorophyll in photosynthesis.", sketch: "6CO₂ + 6H₂O  →  C₆H₁₂O₆ + 6O₂", note: "Show the link between light and gas exchange." },
  { subject: "Mathematics", level: "Class IX", title: "Quadratic Expressions", marks: 30, question: "Factorise x² − 5x + 6, then explain how each factor determines an x-intercept on the graph.", sketch: "x² − 5x + 6 = (x − 2)(x − 3)", note: "Label both roots on your sketch." },
  { subject: "History", level: "Class XI", title: "The Industrial Revolution", marks: 40, question: "Compare two ways that mechanised production changed the working lives of people in nineteenth-century Britain.", sketch: "Factory production   →   Urban migration", note: "Use a specific example for each change." },
];

const paperDate = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

export function Wordmark() {
  return <Link href="/" className={styles.wordmark} aria-label="Foolscap home">foolscap<span>.</span></Link>;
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
        <Link href="/dashboard/toolkit">AI Teacher’s Toolkit</Link>
        <Link href="/dashboard/settings">Account settings</Link>
        <button type="button" onClick={() => {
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
  const stroke = useRef(false);
  const sample = samples[selected];
  const createHref = user ? "/dashboard/create" : "/auth?callbackUrl=%2Fdashboard%2Fcreate";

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
    <div className={styles.desk}>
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
          <div className={styles.ledger}><span>THE ASSESSMENT DESK</span><span>Less prep. More possibility.</span></div>
        </header>
        <main>
          <section className={styles.hero} aria-labelledby="desk-heading">
            <div className={styles.heroCopy}>
              <p className={styles.kicker}>YOUR NEXT PAPER STARTS HERE</p>
              <h1 id="desk-heading">A little paper.<br /><span>A lot of <em>possibility.</em></span></h1>
              <p className={styles.intro}>Create, organize, and print classroom assessments. Start with a fresh sheet or pick up a draft.</p>
              <div className={styles.actions}>
                <Link href={createHref} className={styles.primary}>Create an assessment <span aria-hidden="true">+</span></Link>
                <button type="button" className={styles.secondary} onClick={() => { setAnnotations(true); setReplay(value => value + 1); }}>Replay pencil demo</button>
              </div>
              <a className={styles.browse} href="#papers">{user ? "Browse your papers" : "Log in to see your assignments"}</a>
              <div className={styles.subjects} role="group" aria-label="Sample subject">
                <span>Sample papers</span>
                {samples.map((item, index) => <button type="button" key={item.subject} aria-pressed={selected === index} onClick={() => chooseSample(index)}>{item.subject}</button>)}
              </div>
            </div>
            <div className={styles.stage}>
              <div className={styles.stack}>
                <article className={styles.sheet} aria-label={`Sample assessment, ${sample.subject}`}>
                  <div className={styles.holes} aria-hidden="true" />
                  <header className={styles.sheetHeader}><span>FOOLSCAP / ASSESSMENT</span><span>1 HOUR &nbsp; · &nbsp; {sample.marks} MARKS</span></header>
                  <p className={styles.kicker}>{sample.subject} · {sample.level}</p>
                  <h2>{sample.title}</h2>
                  <div className={styles.sheetMeta}><span>Section A — Structured Questions</span><span>Answer in ink</span></div>
                  <p className={styles.sheetQuestion}>{sample.question}</p>
                  <div className={styles.work}>
                    <p>{sample.sketch}</p>
                    {annotations && <div key={replay} className={styles.annotation}><span aria-hidden="true">✓</span>{sample.note}</div>}
                  </div>
                  <div className={styles.sheetFooter}><span>Foolscap Ruled Sheet</span><span className={styles.stamp}>READY TO PRINT</span></div>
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
          <PaperFile signedIn={!!user} createHref={createHref} initialPapers={initialPapers} />
        </main>
      </div>
      <footer className={styles.footer}><Wordmark /><a href="#top">Back to Writing Desk</a></footer>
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

function PaperFile({ signedIn, createHref, initialPapers }: {
  signedIn: boolean; createHref: string; initialPapers?: Paper[];
}) {
  const [papers, setPapers] = useState<Paper[]>(() => initialPapers ?? []);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All papers");
  const [state, setState] = useState<"loading" | "ready" | "error">(() =>
    !signedIn || initialPapers !== undefined ? "ready" : "loading"
  );
  const [loadCount, setLoadCount] = useState(0);
  const [paperId, setPaperId] = useState("");
  const search = query.trim().toLowerCase();
  const matchingPapers = papers.filter(paper => {
    const status = paper.status ?? "completed";
    return paper.title.toLowerCase().includes(search) &&
      (filter === "All papers" || (filter === "Completed" ? status === "completed" : status === "pending" || status === "processing"));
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
            {signedIn ? ["All papers", "Completed", "In progress"].map(item =>
              <button key={item} type="button" aria-pressed={item === filter} onClick={() => setFilter(item)}>{item}</button>,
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
                  <article><p>{active.status === "failed" ? "Generation failed" : (active.status === "pending" || active.status === "processing") ? "In progress" : "Completed"}</p>
                    <h3>{active.title}</h3>
                    {(active.totalQuestions !== undefined || active.totalMarks !== undefined) && (
                      <p>{active.totalQuestions ?? 0} questions · {active.totalMarks ?? 0} marks</p>
                    )}
                    {(active.status === "completed" || active.status === "failed" || !active.status) && <Link className={styles.secondary} href={`/dashboard/output/${active._id}`}>Open paper</Link>}
                  </article>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
