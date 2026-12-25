"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { UploadCloud, Plus, Minus, X, ChevronDown, FileText, KeyRound, ExternalLink } from "lucide-react";
import { useAssessmentStore } from "@/store/useAssessmentStore";
import { useSocketStore } from "@/store/useSocketStore";
import { useAssignmentLifecycle } from "@/hooks/useAssignmentLifecycle";
import { captureEvent } from "@/lib/analytics";
import { Wordmark } from "@/components/foolscap/WritingDesk";
import styles from "@/components/foolscap/foolscap.module.css";

const PREDEFINED_OPTIONS = ["Single Correct", "Multiple Correct", "Numerical Answer Type", "Integer Type"];
const BYOK_STORAGE_KEY = "graphite_fallback_gemini_key";

export function CreatePaperDesk() {
  const store = useAssessmentStore();
  const { isConnected, disconnect } = useSocketStore();
  const { submitAssignment } = useAssignmentLifecycle({
    redirectTo: (id) => `/?paper=${id}#papers`,
  });

  const [dragActive, setDragActive] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [showFallbackKey, setShowFallbackKey] = useState(false);
  const [highlightByok, setHighlightByok] = useState(false);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const byokCardRef = useRef<HTMLElement>(null);
  const byokInputRef = useRef<HTMLInputElement>(null);

  const {
    file,
    title,
    dueDate,
    questionTypes,
    totalQuestions,
    totalMarks,
    instructions,
    includeAnswerKey,
    fallbackApiKey,
    status,
    errorMessage,
    setFormField,
  } = store;

  useEffect(() => {
    if (status === "success" || status === "error") {
      useAssessmentStore.setState({ status: "idle", errorMessage: null });
    }
    if (useAssessmentStore.getState().questionTypes.length === 0) {
      useAssessmentStore.getState().addQuestionType({
        type: "Single Correct",
        count: 10,
        marks: 2,
      });
    }
    try {
      const saved = window.localStorage.getItem(BYOK_STORAGE_KEY);
      if (saved && !useAssessmentStore.getState().fallbackApiKey) {
        useAssessmentStore.getState().setFormField("fallbackApiKey", saved);
      }
    } catch {
      // Ignore storage access errors in restricted browsing modes.
    }
  }, []);

  const handleFallbackKeyChange = (value: string) => {
    setFormField("fallbackApiKey", value);
    try {
      const trimmed = value.trim();
      if (trimmed) {
        window.localStorage.setItem(BYOK_STORAGE_KEY, trimmed);
      } else {
        window.localStorage.removeItem(BYOK_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access errors.
    }
  };

  useEffect(() => {
    const totalQ = questionTypes.reduce((acc, curr) => acc + curr.count, 0);
    const totalM = Math.round(questionTypes.reduce((acc, curr) => acc + curr.count * curr.marks, 0) * 100) / 100;
    if (totalQuestions !== totalQ) setFormField("totalQuestions", totalQ);
    if (totalMarks !== totalM) setFormField("totalMarks", totalM);
  }, [questionTypes, totalQuestions, totalMarks, setFormField]);

  const handleFilePick = (picked: File | null) => {
    setFormField("file", picked);
    if (picked) setValidationError(null);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) handleFilePick(dropped);
  };

  const handleCancelDraft = () => {
    captureEvent("paper_generation_cancelled", { total_questions: totalQuestions, total_marks: totalMarks });
    disconnect();
    store.setJobStatus("idle");
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setValidationError(null);

    if (questionTypes.length === 0) {
      setValidationError("Add at least one question type to build your paper.");
      return;
    }

    if (!file && instructions.trim().length === 0) {
      setValidationError("Provide a topic or description, or upload source material.");
      instructionsRef.current?.focus();
      return;
    }

    if (!title.trim() && instructions.trim()) {
      setFormField("title", instructions.trim().slice(0, 60));
    }

    captureEvent("paper_generation_submitted", {
      total_questions: totalQuestions,
      total_marks: totalMarks,
      section_count: questionTypes.length,
      has_file: !!file,
      has_instructions: instructions.trim().length > 0,
      include_answer_key: Boolean(includeAnswerKey),
      has_byok_key: fallbackApiKey.trim().length > 0,
    });
    void submitAssignment();
  };

  const isGenerating = status === "queued" || status === "processing" || status === "success";
  const activeError = validationError || errorMessage;
  const isQuotaOrKeyError = !!errorMessage && /quota|limit|api key|429|rejected/i.test(errorMessage);

  const focusByokField = () => {
    captureEvent("byok_focus_clicked", { from_quota_error: isQuotaOrKeyError });
    byokCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightByok(true);
    setTimeout(() => {
      byokInputRef.current?.focus();
    }, 150);
    setTimeout(() => {
      setHighlightByok(false);
    }, 1800);
  };

  return (
    <div className={styles.desk}>
      <div className={styles.canvas}>
        <header className={styles.header}>
          <div className={styles.topline}>
            <div className={styles.brand}>
              <Wordmark />
              <span>A place for good questions.</span>
            </div>
            <nav aria-label="Main navigation" className={styles.nav}>
              <Link href="/">Writing Desk</Link>
              <Link href="/#papers">Paper File</Link>
              <Link className={styles.signIn} href="/">
                Back to desk
              </Link>
            </nav>
          </div>
          <div className={styles.ledger}>
            <span>AI QUESTION PAPER GENERATOR</span>
            <span className={styles.socketPill}>
              <span className={styles.socketDot} data-online={isConnected ? "true" : "false"} aria-hidden="true" />
              {isConnected ? "Live desk connected" : "Standard sync ready"}
            </span>
          </div>
        </header>

        <main className={styles.createMain}>
          {isGenerating ? (
            <div key="drafting" className={`${styles.draftingWrap} ${styles.stateSwap}`}>
              <div className={styles.stack}>
                <article className={`${styles.sheet} ${styles.draftingSheet}`} aria-live="polite">
                  <div className={styles.holes} aria-hidden="true" />
                  <header className={styles.sheetHeader}>
                    <span>GRAPHITE / DRAFTING</span>
                    <span>
                      {totalQuestions} QUESTIONS &nbsp;·&nbsp; {totalMarks} MARKS
                    </span>
                  </header>
                  <p className={styles.kicker}>{status === "queued" ? "QUEUED ON DESK" : "WRITING IN PROGRESS"}</p>
                  <h1>Drafting your question paper…</h1>
                  <p>
                    {title.trim() ? `“${title.trim()}” — ` : ""}
                    This usually takes 10–15 seconds. Keep this sheet open and we’ll open your paper as soon as it’s ready.
                  </p>
                  <div className={styles.draftStage} aria-hidden="true">
                    <svg className={styles.draftStroke} viewBox="0 0 220 18" fill="none">
                      <path
                        d="M2 13 C 10 4, 16 14, 24 8 C 32 3, 38 14, 47 9 C 56 4, 62 14, 71 8 C 80 3, 87 14, 96 9 C 105 4, 112 14, 121 8 C 130 4, 137 14, 146 9 C 155 4, 163 14, 172 8 C 181 4, 189 14, 198 9 C 206 5, 212 13, 218 10"
                        stroke="currentColor"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                      />
                    </svg>
                    <div className={styles.draftPencil}>
                      <span className={styles.draftPencilBody} />
                    </div>
                  </div>
                  <div className={styles.actions}>
                    <button type="button" className={styles.secondary} onClick={handleCancelDraft}>
                      Cancel drafting
                    </button>
                  </div>
                </article>
                <span className={styles.clip} aria-hidden="true" />
              </div>
            </div>
          ) : (
            <div key="form" className={`${styles.createLayout} ${styles.stateSwap}`}>
              <div className={styles.stack}>
                <article className={`${styles.sheet} ${styles.createSheet}`} aria-labelledby="create-paper-heading">
                  <div className={styles.holes} aria-hidden="true" />
                  <header className={styles.sheetHeader}>
                    <span>GRAPHITE / NEW ASSESSMENT</span>
                    <span>
                      {totalQuestions} QUESTIONS &nbsp;·&nbsp; {totalMarks} MARKS
                    </span>
                  </header>

                  <p className={styles.kicker}>FRESH SHEET</p>
                  <h1 id="create-paper-heading" className={styles.createTitle}>
                    Set up your question paper.
                  </h1>
                  <p className={styles.createSubtitle}>
                    Name a topic, upload a chapter PDF or notes, and pick your marks distribution.
                  </p>

                  <form className={styles.createForm} onSubmit={handleSubmit} noValidate>
                    {activeError && (
                      <div
                        role="alert"
                        className={isQuotaOrKeyError ? styles.quotaErrorBanner : styles.errorBanner}
                      >
                        <p className={styles.errorBannerTitle}>
                          {isQuotaOrKeyError ? "Gemini quota limit exceeded" : "Could not generate paper"}
                        </p>
                        <p className={styles.errorBannerText}>{activeError}</p>
                        {!validationError && (
                          <button
                            type="button"
                            className={styles.errorActionBtn}
                            onClick={focusByokField}
                          >
                            <KeyRound size={14} aria-hidden="true" />
                            {fallbackApiKey.trim().length > 0
                              ? "Update your Gemini API key"
                              : "Enter your own Gemini API key"}
                          </button>
                        )}
                      </div>
                    )}

                    <div className={styles.createRow2}>
                      <div className={styles.field}>
                        <label htmlFor="paper-title">Paper title</label>
                        <input
                          ref={titleRef}
                          id="paper-title"
                          name="title"
                          type="text"
                          placeholder="e.g. Electrostatics & Capacitance"
                          value={title}
                          onChange={(e) => setFormField("title", e.target.value)}
                          enterKeyHint="next"
                        />
                      </div>

                      <div className={styles.field}>
                        <label htmlFor="paper-due">Due date (optional)</label>
                        <input
                          id="paper-due"
                          name="dueDate"
                          type="date"
                          value={dueDate}
                          onChange={(e) => setFormField("dueDate", e.target.value)}
                        />
                      </div>
                    </div>

                    <div className={styles.field}>
                      <label htmlFor="paper-instructions">
                        Topic, syllabus, or instructions <span aria-hidden="true">*</span>
                      </label>
                      <textarea
                        ref={instructionsRef}
                        id="paper-instructions"
                        name="instructions"
                        rows={3}
                        placeholder="e.g. Class 12 Physics — Gauss's Law, electric potential, and capacitors. Include conceptual and numerical questions."
                        value={instructions}
                        aria-invalid={!!validationError && !file && instructions.trim().length === 0}
                        onChange={(e) => {
                          setFormField("instructions", e.target.value);
                          if (validationError) setValidationError(null);
                        }}
                      />
                      <span className={styles.fieldHint}>
                        Required unless you attach source material below.
                      </span>
                    </div>

                    <div>
                      <span className={styles.qLegend}>Source material (optional)</span>
                      <div
                        className={styles.dropzone}
                        data-drag={dragActive ? "true" : "false"}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragActive(true);
                        }}
                        onDragLeave={() => setDragActive(false)}
                        onDrop={handleDrop}
                      >
                        <UploadCloud size={22} strokeWidth={2} aria-hidden="true" />
                        <span className={styles.dropzoneTitle}>
                          Drop notes, question bank, or chapter file here
                        </span>
                        <span className={styles.dropzoneMeta}>JPEG, PNG, TXT, RTF, PDF · up to 10MB</span>
                        <input
                          id="paper-file"
                          name="file"
                          type="file"
                          className={`${styles.visuallyHidden} ${styles.dropzoneInput}`}
                          accept="image/jpeg, image/png, text/plain, application/rtf, text/rtf, .rtf, application/pdf, .pdf"
                          onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                        />
                        <label htmlFor="paper-file" className={styles.dropzoneBtn}>
                          Browse files
                        </label>
                        {file && (
                          <div className={styles.filePill}>
                            <FileText size={14} aria-hidden="true" />
                            <span>{file.name}</span>
                            <button
                              type="button"
                              aria-label={`Remove ${file.name}`}
                              onClick={() => handleFilePick(null)}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <fieldset className={styles.qFieldset}>
                      <legend className={styles.qLegend}>Question sections &amp; marks</legend>
                      <div className={styles.qList}>
                        {questionTypes.map((qType, index) => {
                          const isPredefined = PREDEFINED_OPTIONS.includes(qType.type);
                          const selectId = `q-type-${index}`;
                          return (
                            <div key={index} className={styles.qRow}>
                              <div className={styles.qTypeWrap}>
                                <label htmlFor={selectId}>Question type</label>
                                {isPredefined ? (
                                  <div className={styles.selectWrap}>
                                    <select
                                      id={selectId}
                                      value={qType.type}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        store.updateQuestionType(index, {
                                          ...qType,
                                          type: val === "Custom..." ? "" : val,
                                        });
                                      }}
                                    >
                                      {PREDEFINED_OPTIONS.map((opt) => (
                                        <option key={opt} value={opt}>
                                          {opt}
                                        </option>
                                      ))}
                                      <option value="Custom...">Custom type…</option>
                                    </select>
                                    <ChevronDown size={15} className={styles.selectChevron} aria-hidden="true" />
                                  </div>
                                ) : (
                                  <div className={styles.customTypeRow}>
                                    <input
                                      id={selectId}
                                      type="text"
                                      placeholder="e.g. Short Answer"
                                      value={qType.type}
                                      onChange={(e) =>
                                        store.updateQuestionType(index, { ...qType, type: e.target.value })
                                      }
                                    />
                                    <button
                                      type="button"
                                      className={styles.resetLink}
                                      onClick={() =>
                                        store.updateQuestionType(index, { ...qType, type: PREDEFINED_OPTIONS[0] })
                                      }
                                    >
                                      Preset
                                    </button>
                                  </div>
                                )}
                              </div>

                              <div className={styles.stepperGroup}>
                                <span>Questions</span>
                                <div className={styles.stepper}>
                                  <button
                                    type="button"
                                    aria-label={`Decrease questions for section ${index + 1}`}
                                    onClick={() =>
                                      store.updateQuestionType(index, {
                                        ...qType,
                                        count: Math.max(1, qType.count - 1),
                                      })
                                    }
                                  >
                                    <Minus size={14} />
                                  </button>
                                  <output>{qType.count}</output>
                                  <button
                                    type="button"
                                    aria-label={`Increase questions for section ${index + 1}`}
                                    onClick={() =>
                                      store.updateQuestionType(index, { ...qType, count: qType.count + 1 })
                                    }
                                  >
                                    <Plus size={14} />
                                  </button>
                                </div>
                              </div>

                              <div className={styles.stepperGroup}>
                                <span>Marks each</span>
                                <div className={styles.stepper}>
                                  <button
                                    type="button"
                                    aria-label={`Decrease marks for section ${index + 1}`}
                                    onClick={() =>
                                      store.updateQuestionType(index, {
                                        ...qType,
                                        marks: Math.max(1, qType.marks - 1),
                                      })
                                    }
                                  >
                                    <Minus size={14} />
                                  </button>
                                  <output>{qType.marks}</output>
                                  <button
                                    type="button"
                                    aria-label={`Increase marks for section ${index + 1}`}
                                    onClick={() =>
                                      store.updateQuestionType(index, { ...qType, marks: qType.marks + 1 })
                                    }
                                  >
                                    <Plus size={14} />
                                  </button>
                                </div>
                              </div>

                              <button
                                type="button"
                                className={styles.qRemove}
                                aria-label={`Remove section ${index + 1}`}
                                onClick={() => store.removeQuestionType(index)}
                              >
                                <X size={16} />
                              </button>
                            </div>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        className={styles.addTypeBtn}
                        onClick={() => {
                          store.addQuestionType({ type: "Single Correct", count: 5, marks: 2 });
                          if (validationError) setValidationError(null);
                        }}
                      >
                        <Plus size={15} aria-hidden="true" />
                        Add section
                      </button>
                    </fieldset>

                    <label className={styles.answerKeyOption} htmlFor="paper-include-answer-key">
                      <input
                        id="paper-include-answer-key"
                        name="includeAnswerKey"
                        type="checkbox"
                        checked={Boolean(includeAnswerKey)}
                        onChange={(e) => setFormField("includeAnswerKey", e.target.checked)}
                      />
                      <span className={styles.answerKeyOptionText}>
                        <strong>Generate answer key</strong>
                        <span>
                          Optional. Drafts marks-aware answers, formulas, and derivations asynchronously after your question paper is ready.
                        </span>
                      </span>
                    </label>

                    <div className={styles.createFooter}>
                      <Link href="/" className={styles.secondary}>
                        &larr; Back to Writing Desk
                      </Link>
                      <button type="submit" className={styles.primary}>
                        Generate a paper <span aria-hidden="true">+</span>
                      </button>
                    </div>
                  </form>
                </article>
                <span className={styles.clip} aria-hidden="true" />
              </div>

              <div className={styles.blueprintStack}>
                <aside className={styles.blueprintCard} aria-label="Paper blueprint">
                  <h2>Paper Blueprint</h2>
                  <div className={styles.blueprintStats}>
                    <div className={styles.blueprintStat}>
                      <span>Questions</span>
                      <strong>{totalQuestions}</strong>
                    </div>
                    <div className={styles.blueprintStat}>
                      <span>Total Marks</span>
                      <strong>{totalMarks}</strong>
                    </div>
                  </div>
                  <div className={styles.blueprintRows}>
                    <div className={styles.blueprintRow}>
                      <span>Title</span>
                      <strong>{title.trim() || "Untitled paper"}</strong>
                    </div>
                    <div className={styles.blueprintRow}>
                      <span>Material</span>
                      <strong>{file ? file.name : instructions.trim() ? "Topic prompt" : "Not added yet"}</strong>
                    </div>
                    <div className={styles.blueprintRow}>
                      <span>Answer key</span>
                      <strong>{includeAnswerKey ? "Included" : "Not included"}</strong>
                    </div>
                    {questionTypes.map((qt, i) => (
                      <div key={i} className={styles.blueprintRow}>
                        <span>{qt.type.trim() || `Section ${i + 1}`}</span>
                        <strong>
                          {qt.count} × {qt.marks}m
                        </strong>
                      </div>
                    ))}
                  </div>
                </aside>

                <section
                  ref={byokCardRef}
                  className={`${styles.byokCard} ${highlightByok ? styles.byokCardHighlight : ""}`}
                  aria-labelledby="byok-heading"
                >
                  <div className={styles.byokHeader}>
                    <h2 id="byok-heading" className={styles.byokTitle}>
                      <KeyRound size={15} aria-hidden="true" />
                      <span>Bring your own Gemini key</span>
                    </h2>
                    <span
                      className={styles.byokStatus}
                      data-active={fallbackApiKey.trim().length > 0 ? "true" : "false"}
                    >
                      {fallbackApiKey.trim().length > 0 ? "Saved" : "Optional"}
                    </span>
                  </div>
                  <div className={styles.byokBody}>
                    <p className={styles.byokNote}>
                      If Graphite’s shared quota hits a limit, we’ll automatically fall back to your Gemini key. Saved only in this browser — never stored in our database.
                    </p>
                    <label htmlFor="fallback-gemini-key" className={styles.visuallyHidden}>
                      Your Gemini API key
                    </label>
                    <div className={`${styles.byokInputRow} ph-no-capture`}>
                      <input
                        ref={byokInputRef}
                        id="fallback-gemini-key"
                        name="fallbackGeminiKey"
                        type={showFallbackKey ? "text" : "password"}
                        placeholder="AIza…"
                        value={fallbackApiKey}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        onChange={(e) => handleFallbackKeyChange(e.target.value)}
                      />
                      <button
                        type="button"
                        className={styles.byokMiniBtn}
                        aria-pressed={showFallbackKey}
                        onClick={() => setShowFallbackKey((v) => !v)}
                      >
                        {showFallbackKey ? "Hide" : "Show"}
                      </button>
                    </div>
                    <div className={styles.byokFooter}>
                      <a
                        href="https://aistudio.google.com/app/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.byokLink}
                      >
                        Get a free Gemini key
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                      {fallbackApiKey.trim().length > 0 && (
                        <button
                          type="button"
                          className={styles.byokClear}
                          onClick={() => handleFallbackKeyChange("")}
                        >
                          Clear key
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              </div>
            </div>
          )}
        </main>
      </div>
      <footer className={styles.footer}>
        <Wordmark />
        <Link href="/">Back to Writing Desk</Link>
      </footer>
    </div>
  );
}
