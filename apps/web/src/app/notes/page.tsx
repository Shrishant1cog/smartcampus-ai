"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  DOCUMENT_CATEGORIES,
  type AcademicCatalogPayload,
  type AuthenticatedUser,
  type DocumentCategory,
  type FileIngestionOutcomePayload,
  type FileRecordDto,
  type LibraryResourceDto,
  type SubjectDto,
} from "@smartcampus/contracts";
import {
  apiBaseUrl,
  authenticatedFileContentUrl,
  decideReviewFile,
  fetchCurrentUser,
  fetchFileReviewQueue,
  fetchLibraryResources,
  fetchOnboardingCatalog,
  fetchRelevantResources,
  toggleBookmarkResource,
  updateResourceMetadata,
  uploadAcademicFile,
} from "../../lib/api";
import { LoadingScreen } from "../../components/LoadingScreen";
import { SignInButton } from "../../components/SignInButton";
import { DEMO_NOTES } from "../../lib/demo-data";

export default function NotesLibraryPage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [catalog, setCatalog] = useState<AcademicCatalogPayload | null>(null);
  const [subjects, setSubjects] = useState<SubjectDto[]>([]);
  const [resources, setResources] = useState<readonly LibraryResourceDto[]>([]);
  const [relevant, setRelevant] = useState<readonly LibraryResourceDto[]>([]);
  const [reviewQueue, setReviewQueue] = useState<FileRecordDto[]>([]);
  const [tab, setTab] = useState<"relevant" | "all" | "bookmarked">("relevant");
  const [search, setSearch] = useState("");
  const [branchId, setBranchId] = useState("");
  const [semesterId, setSemesterId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [viewerResource, setViewerResource] = useState<LibraryResourceDto | null>(null);
  const [editing, setEditing] = useState<LibraryResourceDto | null>(null);
  const [editModule, setEditModule] = useState("");
  const [editCategory, setEditCategory] = useState<DocumentCategory>("notes");
  const [editSubjectId, setEditSubjectId] = useState("");
  const [uploadOutcome, setUploadOutcome] = useState<FileIngestionOutcomePayload | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refreshLibrary(activeTab = tab) {
    setError(null);
    const [relRes, listRes] = await Promise.all([
      fetchRelevantResources(),
      fetchLibraryResources({
        q: search || undefined,
        branchId: branchId || undefined,
        semesterId: semesterId || undefined,
        subjectId: subjectId || undefined,
        bookmarked: activeTab === "bookmarked",
      }),
    ]);

    if (relRes.ok) setRelevant(relRes.data.relevant);
    if (listRes.ok) setResources(listRes.data.resources);
  }

  useEffect(() => {
    async function init() {
      const me = await fetchCurrentUser();
      if (!me.ok) {
        setUser(null);
        setLoading(false);
        return;
      }
      setUser(me.data.user);

      const [catRes, subRes] = await Promise.all([
        fetchOnboardingCatalog(),
        fetch(`${apiBaseUrl()}/academic/subjects`, { credentials: "include", cache: "no-store" })
          .then((r) => r.json())
          .catch(() => ({ ok: false })),
      ]);

      if (catRes.ok) setCatalog(catRes.data);
      if (subRes?.ok && Array.isArray(subRes.data?.subjects)) {
        setSubjects(subRes.data.subjects as SubjectDto[]);
      }

      if (me.data.user.role === "hod" || me.data.user.role === "admin") {
        const rq = await fetchFileReviewQueue();
        if (rq.ok) setReviewQueue(rq.data.files);
      }

      await refreshLibrary("relevant");
      setLoading(false);
    }
    void init();
  }, []);

  const filteredSemesters = useMemo(
    () => (catalog?.semesters ?? []).filter((s) => !branchId || s.branchId === branchId),
    [catalog, branchId],
  );
  const filteredSubjects = useMemo(
    () =>
      subjects.filter(
        (sub) =>
          (!branchId || sub.branchId === branchId) &&
          (!semesterId || sub.semesterId === semesterId || sub.semesterId === null),
      ),
    [subjects, branchId, semesterId],
  );

  async function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    setTab("all");
    await refreshLibrary("all");
  }

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    if (!selectedFile) return;
    setError(null);
    setUploadOutcome(null);
    const res = await uploadAcademicFile(selectedFile, branchId || undefined);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setUploadOutcome(res.data);
    setSelectedFile(null);
    await refreshLibrary(tab);
  }

  async function handleBookmark(item: LibraryResourceDto) {
    const res = await toggleBookmarkResource(item.id, !item.isBookmarked);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await refreshLibrary(tab);
  }

  async function handleSaveCorrection(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const res = await updateResourceMetadata(editing.id, {
      ...(editSubjectId ? { subjectId: editSubjectId } : {}),
      moduleName: editModule || null,
      category: editCategory,
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setEditing(null);
    await refreshLibrary(tab);
  }

  async function handleReviewDecision(fileId: string, decision: "accept" | "reject") {
    const fallbackSubjectId = subjects[0]?.id;
    const res = await decideReviewFile(fileId, {
      decision,
      ...(decision === "accept" && fallbackSubjectId ? { subjectId: fallbackSubjectId } : {}),
      ...(decision === "reject" ? { reason: "Rejected during academic review" } : {}),
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    const rq = await fetchFileReviewQueue();
    if (rq.ok) setReviewQueue(rq.data.files);
    await refreshLibrary(tab);
  }

  if (loading) {
    return <LoadingScreen message="Loading academic library…" />;
  }

  if (!user) {
    return (
      <div className="stack">
        <section className="card sc-enter">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h1 className="card__title" style={{ margin: 0 }}>
                AI Notes Library <span className="badge badge--pending">Demo Preview</span>
              </h1>
              <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
                Sign in to access your branch&apos;s notes and PDF viewer.
              </p>
            </div>
            <SignInButton />
          </div>
        </section>
        <section className="card stack sc-enter sc-enter--d1">
          {DEMO_NOTES.map((n) => (
            <div key={n.id} className="list-item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{n.title}</strong>
                <span className="badge badge--ok">{n.category}</span>
              </div>
              <div className="muted" style={{ fontSize: "0.84rem" }}>
                {n.subject} — {n.summary}
              </div>
            </div>
          ))}
        </section>
      </div>
    );
  }

  const displayedList =
    tab === "relevant" && !search && !branchId && !semesterId && !subjectId ? relevant : resources;

  return (
    <div className="stack">
      {error ? <p className="error-text">{error}</p> : null}

      <section className="card stack">
        <h1 className="card__title">Academic Notes &amp; Resources</h1>
        <form className="row" onSubmit={handleSearchSubmit}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subject, module, filename, or summary"
            aria-label="Search resources"
          />
          <select
            aria-label="Filter by branch"
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setSemesterId("");
              setSubjectId("");
            }}
          >
            <option value="">All branches</option>
            {(catalog?.branches ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by semester"
            value={semesterId}
            onChange={(e) => {
              setSemesterId(e.target.value);
              setSubjectId("");
            }}
          >
            <option value="">All semesters</option>
            {filteredSemesters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by subject"
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
          >
            <option value="">All subjects</option>
            {filteredSubjects.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.code} — {sub.name}
              </option>
            ))}
          </select>
          <button type="submit" className="btn">
            Search
          </button>
        </form>

        <div className="row">
          <button
            type="button"
            className={`btn ${tab === "relevant" ? "" : "btn--secondary"}`}
            onClick={() => {
              setTab("relevant");
              void refreshLibrary("relevant");
            }}
          >
            Relevant
          </button>
          <button
            type="button"
            className={`btn ${tab === "all" ? "" : "btn--secondary"}`}
            onClick={() => {
              setTab("all");
              void refreshLibrary("all");
            }}
          >
            All Accepted
          </button>
          <button
            type="button"
            className={`btn ${tab === "bookmarked" ? "" : "btn--secondary"}`}
            onClick={() => {
              setTab("bookmarked");
              void refreshLibrary("bookmarked");
            }}
          >
            Bookmarked
          </button>
        </div>
      </section>

      <section className="card stack">
        <h2 className="card__title">Upload Academic Resource</h2>
        <form className="row" onSubmit={handleUpload}>
          <input
            type="file"
            onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            required
          />
          <button type="submit" className="btn" disabled={!selectedFile}>
            Upload &amp; Analyze
          </button>
        </form>
        {uploadOutcome ? (
          <div className="muted">
            Outcome: <strong>{uploadOutcome.outcome}</strong> — {uploadOutcome.message} (
            {uploadOutcome.file.generatedName ?? uploadOutcome.file.originalName})
          </div>
        ) : null}
      </section>

      {viewerResource ? (
        <section className="card stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>{viewerResource.generatedName ?? viewerResource.originalName}</strong>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => setViewerResource(null)}
            >
              Close Viewer
            </button>
          </div>
          <iframe
            title={viewerResource.generatedName ?? viewerResource.originalName}
            src={authenticatedFileContentUrl(viewerResource.id)}
            style={{ width: "100%", height: "34rem", border: "1px solid var(--border)" }}
          />
        </section>
      ) : null}

      {editing ? (
        <section className="card stack">
          <h2 className="card__title">
            Correct Classification: {editing.generatedName ?? editing.originalName}
          </h2>
          <form className="form" onSubmit={handleSaveCorrection}>
            <div className="field">
              <label htmlFor="edit-subject">Subject</label>
              <select
                id="edit-subject"
                value={editSubjectId}
                onChange={(e) => setEditSubjectId(e.target.value)}
              >
                <option value="">Unchanged</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="edit-module">Module</label>
              <input
                id="edit-module"
                value={editModule}
                onChange={(e) => setEditModule(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="edit-cat">Category</label>
              <select
                id="edit-cat"
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value as DocumentCategory)}
              >
                {DOCUMENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="row">
              <button type="submit" className="btn">
                Save Changes
              </button>
              <button type="button" className="btn btn--secondary" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="card stack">
        {displayedList.length === 0 ? (
          <p className="muted">No accepted resources match your current filters.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Resource</th>
                <th>Subject &amp; Module</th>
                <th>Uploaded By</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {displayedList.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div>
                      <strong>{item.generatedName ?? item.originalName}</strong>{" "}
                      <span className="badge badge--ok">v{item.version}</span>
                    </div>
                    <div className="muted">
                      Original: {item.originalName} · {item.category ?? "notes"}
                    </div>
                  </td>
                  <td>
                    {item.subjectName ? (
                      <span
                        className="badge"
                        style={{
                          backgroundColor: `${item.colorHex ?? "#0d9488"}1a`,
                          color: item.colorHex ?? "#0d9488",
                        }}
                      >
                        {item.subjectName}
                      </span>
                    ) : (
                      "—"
                    )}
                    <div className="muted">{item.moduleName ?? ""}</div>
                  </td>
                  <td>
                    <div>{item.uploadedByName}</div>
                    <div className="muted">{new Date(item.createdAt).toLocaleDateString()}</div>
                  </td>
                  <td>
                    <div className="row">
                      <button type="button" className="btn" onClick={() => setViewerResource(item)}>
                        View
                      </button>
                      <button
                        type="button"
                        className="btn btn--secondary"
                        onClick={() => handleBookmark(item)}
                      >
                        {item.isBookmarked ? "Bookmarked" : "Bookmark"}
                      </button>
                      {(user.role === "teacher" ||
                        user.role === "hod" ||
                        user.role === "admin") && (
                        <button
                          type="button"
                          className="btn btn--secondary"
                          onClick={() => {
                            setEditing(item);
                            setEditSubjectId(item.subjectId ?? "");
                            setEditModule(item.moduleName ?? "");
                            setEditCategory((item.category as DocumentCategory | null) ?? "notes");
                          }}
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {(user.role === "hod" || user.role === "admin") && reviewQueue.length > 0 ? (
        <section className="card stack">
          <h2 className="card__title">Uncertain Uploads (Review Queue)</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Filename</th>
                <th>Predicted</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {reviewQueue.map((item) => (
                <tr key={item.id}>
                  <td>{item.generatedName ?? item.originalName}</td>
                  <td>
                    {item.category ?? "notes"} · {item.moduleName ?? "Unresolved"}
                  </td>
                  <td>
                    <div className="row">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => handleReviewDecision(item.id, "accept")}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="btn btn--danger"
                        onClick={() => handleReviewDecision(item.id, "reject")}
                      >
                        Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
