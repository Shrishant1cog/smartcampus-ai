"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AI_PROVIDER_TYPES,
  type AiConnectionTestResultDto,
  type AiOverviewPayload,
  type AiProviderSummaryDto,
  type AiProviderType,
  type AiTaskRouteDto,
  type AiTaskType,
  type AuthenticatedUser,
} from "@smartcampus/contracts";
import {
  addAiProviderKey,
  addManualAiModel,
  createAiProvider,
  deleteAiProvider,
  deleteAiProviderKey,
  discoverAiModels,
  fetchAiOverview,
  fetchCurrentUser,
  removeAiModel,
  testAiProvider,
  testAiTaskRoute,
  toggleAiModel,
  updateAiProvider,
  updateAiProviderKey,
  updateAiTaskRoute,
} from "../../../../lib/api";
import { SignInButton } from "../../../../components/SignInButton";

const PROVIDER_LABELS: Record<AiProviderType, string> = {
  groq: "Groq (Recommended)",
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  openrouter: "OpenRouter",
  together: "Together AI",
  mistral: "Mistral",
  deepseek: "DeepSeek",
  ollama: "Ollama (Local)",
  custom_openai: "Custom OpenAI-Compatible",
};

const TASK_LABELS: Record<AiTaskType, string> = {
  document_classification: "Academic Document Classification",
  pdf_understanding: "PDF Document Understanding",
  subject_module_extraction: "Subject & Module Extraction",
  assignment_question_analysis: "Assignment & Question-Paper Analysis",
  whatsapp_nlu: "Natural-Language WhatsApp Understanding",
  event_exam_extraction: "Event & Examination Extraction",
  academic_summaries: "Academic Summaries",
  general_assistance: "General AI Assistance",
};

export default function AdminAiSettingsPage() {
  const [me, setMe] = useState<AuthenticatedUser | null>(null);
  const [overview, setOverview] = useState<AiOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add Provider modal/drawer state (defaults to Groq)
  const [showAddModal, setShowAddModal] = useState(false);
  const [providerType, setProviderType] = useState<AiProviderType>("groq");
  const [displayName, setDisplayName] = useState("Groq Production");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.groq.com/openai/v1");
  const [organizationId, setOrganizationId] = useState("");

  // Selected provider for model selector & key management
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");
  const [modelSearch, setModelSearch] = useState("");
  const [manualModelId, setManualModelId] = useState("");
  const [newKeyLabel, setNewKeyLabel] = useState("Secondary Key");
  const [newKeySecret, setNewKeySecret] = useState("");
  const [newKeyPriority, setNewKeyPriority] = useState(100);
  const [testPrompt, setTestPrompt] = useState("");
  const [testResult, setTestResult] = useState<AiConnectionTestResultDto | null>(null);

  const loadOverview = useCallback(async () => {
    const meRes = await fetchCurrentUser();
    if (!meRes.ok) {
      setMe(null);
      setLoading(false);
      return;
    }
    setMe(meRes.data.user);
    if (meRes.data.user.role !== "admin") {
      setLoading(false);
      return;
    }
    const res = await fetchAiOverview();
    if (!res.ok) {
      setError(res.error.message);
      setLoading(false);
      return;
    }
    setOverview(res.data);
    if (res.data.providers.length > 0 && !selectedProviderId) {
      setSelectedProviderId(res.data.providers[0]!.id);
    }
    setLoading(false);
  }, [selectedProviderId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  function handleProviderTypeChange(nextType: AiProviderType) {
    setProviderType(nextType);
    setDisplayName(PROVIDER_LABELS[nextType].replace(" (Recommended)", ""));
    if (nextType === "groq") setBaseUrl("https://api.groq.com/openai/v1");
    else if (nextType === "ollama") setBaseUrl("http://127.0.0.1:11434/v1");
    else setBaseUrl("");
  }

  async function handleCreateProvider(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await createAiProvider({
      providerType,
      displayName,
      apiKey: apiKey || undefined,
      baseUrl: baseUrl || undefined,
      organizationId: organizationId || undefined,
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    const newId = res.data.providerId;
    setSelectedProviderId(newId);
    setApiKey("");
    setShowAddModal(false);
    setNotice("Provider saved. Run Test Connection & Fetch Models to activate it.");
    await loadOverview();
  }

  async function handleTestProvider(id: string) {
    setError(null);
    setNotice(null);
    const res = await testAiProvider(id, {
      prompt: testPrompt.trim() || undefined,
      activateOnSuccess: true,
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setTestResult(res.data.result);
    if (res.data.result.success) {
      setNotice(
        `Connection passed (${res.data.result.providerType} · ${res.data.result.modelId} in ${res.data.result.latencyMs}ms).`,
      );
    } else {
      setError(res.data.result.errorMessage ?? "Connection test failed");
    }
    await loadOverview();
  }

  async function handleDiscoverModels(id: string) {
    setError(null);
    setNotice(null);
    const res = await discoverAiModels(id);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setNotice(`Discovered ${res.data.discoveredCount} model(s) from provider API.`);
    await loadOverview();
  }

  async function handleToggleProviderActive(p: AiProviderSummaryDto) {
    setError(null);
    const res = await updateAiProvider(p.id, { isActive: !p.isActive });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadOverview();
  }

  async function handleDeleteProvider(id: string) {
    setError(null);
    const res = await deleteAiProvider(id);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    if (selectedProviderId === id) setSelectedProviderId("");
    await loadOverview();
  }

  async function handleAddKey(e: FormEvent) {
    e.preventDefault();
    if (!selectedProviderId || !newKeySecret.trim()) return;
    setError(null);
    const res = await addAiProviderKey(selectedProviderId, {
      label: newKeyLabel,
      apiKey: newKeySecret,
      priority: newKeyPriority,
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setNewKeySecret("");
    setNotice("API key encrypted and stored.");
    await loadOverview();
  }

  async function handleAddManualModel(e: FormEvent) {
    e.preventDefault();
    if (!selectedProviderId || !manualModelId.trim()) return;
    setError(null);
    const res = await addManualAiModel(selectedProviderId, { modelId: manualModelId.trim() });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setManualModelId("");
    setNotice("Model registered.");
    await loadOverview();
  }

  async function handleSaveTaskRoute(route: AiTaskRouteDto) {
    setError(null);
    setNotice(null);
    const res = await updateAiTaskRoute(route.taskType, {
      isEnabled: route.isEnabled,
      primaryProviderId: route.primaryProviderId,
      primaryModelId: route.primaryModelId,
      fallbackOrder: [...route.fallbackOrder],
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setNotice(`Saved routing for ${TASK_LABELS[route.taskType]}.`);
    await loadOverview();
  }

  async function handleTestTask(taskType: AiTaskType) {
    setError(null);
    const res = await testAiTaskRoute(taskType);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setTestResult(res.data.result);
    setNotice(`Task "${TASK_LABELS[taskType]}" succeeded in ${res.data.result.latencyMs}ms.`);
    await loadOverview();
  }

  if (loading) {
    return (
      <section className="card">
        <p className="muted">Loading AI configuration...</p>
      </section>
    );
  }

  if (!me) {
    return (
      <section className="card stack">
        <h1 className="card__title">Sign in required</h1>
        <p className="muted">Sign in with an administrator account to configure AI providers.</p>
        <div>
          <SignInButton />
        </div>
      </section>
    );
  }

  if (me.role !== "admin") {
    return (
      <section className="card">
        <h1 className="card__title">Administrator access required</h1>
        <p className="muted">
          Only verified administrators can manage AI providers, API keys, and model routing.
        </p>
      </section>
    );
  }

  const providers = overview?.providers ?? [];
  const selectedProvider =
    providers.find((p) => p.id === selectedProviderId) ?? providers[0] ?? null;
  const filteredModels = (selectedProvider?.models ?? []).filter(
    (m) =>
      !modelSearch.trim() ||
      m.modelId.toLowerCase().includes(modelSearch.toLowerCase()) ||
      m.displayName.toLowerCase().includes(modelSearch.toLowerCase()),
  );

  return (
    <div className="stack">
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h1 className="card__title" style={{ margin: 0 }}>
              AI PROVIDERS &amp; MODELS
            </h1>
            <p className="muted" style={{ margin: 0 }}>
              Connect Groq, Gemini, OpenAI, Claude, OpenRouter, Ollama, or custom OpenAI endpoints.
            </p>
          </div>
          <button type="button" className="btn" onClick={() => setShowAddModal((prev) => !prev)}>
            {showAddModal ? "Close Form" : "Add Provider"}
          </button>
        </div>

        {overview && !overview.configured && (
          <div className="list-item" style={{ marginTop: "0.75rem", background: "var(--warn-bg)" }}>
            <strong>
              AI is not configured yet. Connect an AI provider to activate document intelligence and
              AI-powered features.
            </strong>
            <div className="row" style={{ marginTop: "0.5rem" }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  handleProviderTypeChange("groq");
                  setShowAddModal(true);
                }}
              >
                Guided Setup with Groq
              </button>
            </div>
          </div>
        )}

        {notice && (
          <p className="badge badge--ok" style={{ marginTop: "0.5rem" }}>
            {notice}
          </p>
        )}
        {error && (
          <p className="error-text" style={{ marginTop: "0.5rem" }}>
            {error}
          </p>
        )}

        {(overview?.recentEvents ?? []).length > 0 && (
          <div style={{ marginTop: "1rem" }}>
            <strong>Recent Error Classifications &amp; Fallback Activity</strong>
            <table className="table" style={{ marginTop: "0.5rem" }}>
              <thead>
                <tr>
                  <th>Provider / Model</th>
                  <th>Task</th>
                  <th>Outcome</th>
                  <th>Fallback</th>
                  <th>Latency</th>
                  <th>Correlation ID</th>
                </tr>
              </thead>
              <tbody>
                {(overview?.recentEvents ?? []).slice(0, 15).map((ev) => (
                  <tr key={ev.id}>
                    <td>
                      <code>{ev.providerType}</code> / <code>{ev.modelId}</code>
                    </td>
                    <td>{ev.taskType}</td>
                    <td>
                      {ev.success ? "Success" : (ev.errorCategory ?? ev.errorCode ?? "Failed")}
                    </td>
                    <td>{ev.isFallback ? "Yes" : "No"}</td>
                    <td>{ev.latencyMs}ms</td>
                    <td>
                      <code>{ev.requestId ? ev.requestId.slice(0, 8) : "—"}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* B. ADD PROVIDER WINDOW */}
      {showAddModal && (
        <section className="card">
          <h2 className="card__title">Add AI Provider</h2>
          <form className="grid-2" onSubmit={handleCreateProvider}>
            <label className="stack" style={{ gap: "0.2rem" }}>
              <span className="muted">Provider</span>
              <select
                className="input"
                value={providerType}
                onChange={(e) => handleProviderTypeChange(e.target.value as AiProviderType)}
              >
                {AI_PROVIDER_TYPES.map((pt) => (
                  <option key={pt} value={pt}>
                    {PROVIDER_LABELS[pt]}
                  </option>
                ))}
              </select>
            </label>
            <label className="stack" style={{ gap: "0.2rem" }}>
              <span className="muted">Display Name</span>
              <input
                className="input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </label>
            <label className="stack" style={{ gap: "0.2rem" }}>
              <span className="muted">API Key (encrypted with AES-256-GCM; never shown again)</span>
              <input
                className="input"
                type="password"
                placeholder={
                  providerType === "ollama" ? "Optional for local Ollama" : "Paste API key"
                }
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                required={providerType !== "ollama"}
              />
            </label>
            <label className="stack" style={{ gap: "0.2rem" }}>
              <span className="muted">Base URL (optional / custom endpoint)</span>
              <input
                className="input"
                placeholder="https://..."
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </label>
            <label className="stack" style={{ gap: "0.2rem" }}>
              <span className="muted">Organization / Project ID (optional)</span>
              <input
                className="input"
                value={organizationId}
                onChange={(e) => setOrganizationId(e.target.value)}
              />
            </label>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <button type="submit" className="btn">
                Save Provider
              </button>
            </div>
          </form>
        </section>
      )}

      {/* A. AI PROVIDERS CARDS */}
      <section className="card">
        <h2 className="card__title">A. Configured AI Providers</h2>
        {providers.length === 0 ? (
          <p className="muted">No providers added yet.</p>
        ) : (
          <div className="grid-2">
            {providers.map((p) => (
              <div key={p.id} className="list-item">
                <div
                  className="row"
                  style={{ justifyContent: "space-between", alignItems: "center" }}
                >
                  <strong>{p.displayName}</strong>
                  <span className={`badge ${p.isActive ? "badge--ok" : "badge--pending"}`}>
                    {p.isActive ? "Active" : p.isVerified ? "Verified (Paused)" : "Unverified"}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: "0.85rem", marginTop: "0.25rem" }}>
                  Type: <code>{p.providerType}</code> · Keys: {p.keys.length} · Models:{" "}
                  {p.models.length}
                </div>
                <div className="muted" style={{ fontSize: "0.85rem" }}>
                  Default model: <code>{p.defaultModelId ?? "None"}</code>
                </div>
                <div className="muted" style={{ fontSize: "0.8rem" }}>
                  Last test:{" "}
                  {p.lastTestedAt
                    ? `${p.lastTestStatus} (${p.lastLatencyMs ?? 0}ms)`
                    : "Not tested yet"}
                </div>
                <div className="row" style={{ marginTop: "0.5rem" }}>
                  <button type="button" className="btn" onClick={() => handleTestProvider(p.id)}>
                    Test Connection
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => handleDiscoverModels(p.id)}
                  >
                    Fetch Models
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => setSelectedProviderId(p.id)}
                  >
                    Manage
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => handleToggleProviderActive(p)}
                  >
                    {p.isActive ? "Disable" : "Enable"}
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => handleDeleteProvider(p.id)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {(overview?.recentEvents ?? []).length > 0 && (
          <div style={{ marginTop: "1rem" }}>
            <strong>Recent Error Classifications &amp; Fallback Activity</strong>
            <table className="table" style={{ marginTop: "0.5rem" }}>
              <thead>
                <tr>
                  <th>Provider / Model</th>
                  <th>Task</th>
                  <th>Outcome</th>
                  <th>Fallback</th>
                  <th>Latency</th>
                  <th>Correlation ID</th>
                </tr>
              </thead>
              <tbody>
                {(overview?.recentEvents ?? []).slice(0, 15).map((ev) => (
                  <tr key={ev.id}>
                    <td>
                      <code>{ev.providerType}</code> / <code>{ev.modelId}</code>
                    </td>
                    <td>{ev.taskType}</td>
                    <td>
                      {ev.success ? "Success" : (ev.errorCategory ?? ev.errorCode ?? "Failed")}
                    </td>
                    <td>{ev.isFallback ? "Yes" : "No"}</td>
                    <td>{ev.latencyMs}ms</td>
                    <td>
                      <code>{ev.requestId ? ev.requestId.slice(0, 8) : "—"}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* C & F. MODEL SELECTOR, KEYS & CONNECTION TEST */}
      {selectedProvider && (
        <section className="card">
          <h2 className="card__title">
            C. Models &amp; API Keys — {selectedProvider.displayName} (
            {selectedProvider.activeKeyCount}/{selectedProvider.configuredKeyCount} active keys)
          </h2>
          {selectedProvider.billingBlockedUntil && (
            <div className="badge badge--warn" style={{ marginBottom: "0.75rem" }}>
              Billing blocked until{" "}
              {new Date(selectedProvider.billingBlockedUntil).toLocaleTimeString()}
            </div>
          )}
          {selectedProvider.providerCooldownUntil && (
            <div className="badge badge--warn" style={{ marginBottom: "0.75rem" }}>
              Provider cooldown until{" "}
              {new Date(selectedProvider.providerCooldownUntil).toLocaleTimeString()}
            </div>
          )}

          <div className="stack" style={{ marginBottom: "1rem" }}>
            <strong>API Keys (masked; secrets never leave backend)</strong>
            {selectedProvider.keys.map((k) => {
              const statusLabel = !k.isActive
                ? "Disabled"
                : k.healthStatus === "rate_limited"
                  ? "Rate Limited"
                  : k.healthStatus === "billing_blocked"
                    ? "Billing Blocked"
                    : k.healthStatus === "cooldown"
                      ? "Cooldown"
                      : k.healthStatus === "invalid"
                        ? "Invalid"
                        : k.healthStatus === "healthy"
                          ? "Healthy"
                          : "Unknown";
              const cooldownExp = k.rateLimitedUntil ?? k.cooldownUntil;
              return (
                <div
                  key={k.id}
                  className="list-item"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.75rem",
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div>
                      <strong>{k.label}</strong>: <code>{k.maskedKey}</code> ·{" "}
                      <span className="badge badge--ok">{statusLabel}</span> · Priority:{" "}
                      <code>{k.priority}</code>
                    </div>
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      Failures: {k.failureCount}
                      {k.lastSuccessAt
                        ? ` · Last success: ${new Date(k.lastSuccessAt).toLocaleTimeString()}`
                        : ""}
                      {k.lastFailureAt
                        ? ` · Last failure: ${new Date(k.lastFailureAt).toLocaleTimeString()}`
                        : ""}
                      {k.lastErrorCategory ? ` (${k.lastErrorCategory})` : ""}
                      {cooldownExp
                        ? ` · Cooldown until: ${new Date(cooldownExp).toLocaleTimeString()}`
                        : ""}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={async () => {
                        const res = await testAiProvider(selectedProvider.id, { keyId: k.id });
                        if (res.ok) setTestResult(res.data.result);
                        await loadOverview();
                      }}
                    >
                      Test Key
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={async () => {
                        const next = Math.max(1, k.priority - 10);
                        await updateAiProviderKey(selectedProvider.id, k.id, { priority: next });
                        await loadOverview();
                      }}
                    >
                      ↑ Priority
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={async () => {
                        await updateAiProviderKey(selectedProvider.id, k.id, {
                          isActive: !k.isActive,
                        });
                        await loadOverview();
                      }}
                    >
                      {k.isActive ? "Disable Key" : "Enable Key"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={async () => {
                        await deleteAiProviderKey(selectedProvider.id, k.id);
                        await loadOverview();
                      }}
                    >
                      Remove Key
                    </button>
                  </div>
                </div>
              );
            })}
            <form className="row" onSubmit={handleAddKey}>
              <input
                className="input"
                style={{ maxWidth: "160px" }}
                placeholder="Key label"
                value={newKeyLabel}
                onChange={(e) => setNewKeyLabel(e.target.value)}
                required
              />
              <input
                className="input"
                type="number"
                min={1}
                max={1000}
                style={{ maxWidth: "90px" }}
                aria-label="Key priority"
                value={newKeyPriority}
                onChange={(e) => setNewKeyPriority(Number(e.target.value) || 100)}
              />
              <input
                className="input"
                type="password"
                placeholder="Add new / rotation API key"
                value={newKeySecret}
                onChange={(e) => setNewKeySecret(e.target.value)}
                required
              />
              <button type="submit" className="btn">
                Add Key
              </button>
            </form>
          </div>

          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <input
              className="input"
              style={{ maxWidth: "280px" }}
              placeholder="Search discovered models..."
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
            />
            <form className="row" onSubmit={handleAddManualModel}>
              <input
                className="input"
                placeholder="Manual model ID (e.g. llama-3.3-70b-versatile)"
                value={manualModelId}
                onChange={(e) => setManualModelId(e.target.value)}
              />
              <button type="submit" className="btn btn--secondary">
                Add Model ID
              </button>
            </form>
          </div>

          <table className="table" style={{ marginTop: "0.75rem" }}>
            <thead>
              <tr>
                <th>Model ID</th>
                <th>Capabilities</th>
                <th>Context</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredModels.map((m) => (
                <tr key={m.id}>
                  <td>
                    <code>{m.modelId}</code>
                  </td>
                  <td style={{ fontSize: "0.8rem" }}>
                    {[
                      m.capabilities.jsonOutput && "JSON",
                      m.capabilities.vision && "Vision",
                      m.capabilities.toolCalling && "Tools",
                      m.capabilities.streaming && "Stream",
                      m.capabilities.embeddings && "Embed",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </td>
                  <td>{m.contextWindow ? m.contextWindow.toLocaleString() : "—"}</td>
                  <td>{m.isEnabled ? "Enabled" : "Disabled"}</td>
                  <td className="row">
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={async () => {
                        await updateAiProvider(selectedProvider.id, { defaultModelId: m.modelId });
                        await loadOverview();
                      }}
                    >
                      Set Default
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={async () => {
                        await toggleAiModel(selectedProvider.id, m.id, !m.isEnabled);
                        await loadOverview();
                      }}
                    >
                      {m.isEnabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={async () => {
                        await removeAiModel(selectedProvider.id, m.id);
                        await loadOverview();
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="row" style={{ marginTop: "0.75rem" }}>
            <input
              className="input"
              placeholder="Optional safe test prompt (no student data)"
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              onClick={() => handleTestProvider(selectedProvider.id)}
            >
              Run Test Prompt
            </button>
          </div>
          {testResult && (
            <div className="list-item" style={{ marginTop: "0.5rem" }}>
              <strong>
                {testResult.success ? "Test Succeeded" : "Test Failed"} ({testResult.providerType} ·{" "}
                {testResult.modelId} · {testResult.latencyMs}ms)
              </strong>
              <div className="muted" style={{ fontSize: "0.85rem" }}>
                {testResult.outputPreview ?? testResult.errorMessage}
              </div>
            </div>
          )}
        </section>
      )}

      {/* D & E. TASK-BASED AI ROUTING & FALLBACKS */}
      <section className="card">
        <h2 className="card__title">D &amp; E. Task-Based Routing &amp; Fallbacks</h2>
        {(overview?.taskRoutes ?? []).length === 0 ? (
          <p className="muted">No task routes configured yet.</p>
        ) : (
          <div className="stack">
            {(overview?.taskRoutes ?? []).map((route) => (
              <TaskRouteRow
                key={route.taskType}
                route={route}
                providers={providers}
                onSave={handleSaveTaskRoute}
                onTest={handleTestTask}
              />
            ))}
          </div>
        )}
      </section>

      {/* G. USAGE & MONITORING */}
      <section className="card">
        <h2 className="card__title">G. Usage &amp; Monitoring</h2>
        {(overview?.usageByProvider ?? []).length === 0 ? (
          <p className="muted">No AI requests recorded yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Requests</th>
                <th>Success / Fail</th>
                <th>Rate Limits</th>
                <th>Fallbacks</th>
                <th>Avg Latency</th>
                <th>Tokens (In / Out)</th>
              </tr>
            </thead>
            <tbody>
              {(overview?.usageByProvider ?? []).map((u) => (
                <tr key={u.providerType}>
                  <td>
                    <code>{u.providerType}</code>
                  </td>
                  <td>{u.totalRequests}</td>
                  <td>
                    {u.successCount} / {u.failureCount}
                  </td>
                  <td>{u.rateLimitCount}</td>
                  <td>{u.fallbackCount}</td>
                  <td>{u.avgLatencyMs}ms</td>
                  <td>
                    {u.totalInputTokens} / {u.totalOutputTokens}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {(overview?.recentEvents ?? []).length > 0 && (
          <div style={{ marginTop: "1rem" }}>
            <strong>Recent Error Classifications &amp; Fallback Activity</strong>
            <table className="table" style={{ marginTop: "0.5rem" }}>
              <thead>
                <tr>
                  <th>Provider / Model</th>
                  <th>Task</th>
                  <th>Outcome</th>
                  <th>Fallback</th>
                  <th>Latency</th>
                  <th>Correlation ID</th>
                </tr>
              </thead>
              <tbody>
                {(overview?.recentEvents ?? []).slice(0, 15).map((ev) => (
                  <tr key={ev.id}>
                    <td>
                      <code>{ev.providerType}</code> / <code>{ev.modelId}</code>
                    </td>
                    <td>{ev.taskType}</td>
                    <td>
                      {ev.success ? "Success" : (ev.errorCategory ?? ev.errorCode ?? "Failed")}
                    </td>
                    <td>{ev.isFallback ? "Yes" : "No"}</td>
                    <td>{ev.latencyMs}ms</td>
                    <td>
                      <code>{ev.requestId ? ev.requestId.slice(0, 8) : "—"}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function TaskRouteRow({
  route,
  providers,
  onSave,
  onTest,
}: {
  route: AiTaskRouteDto;
  providers: readonly AiProviderSummaryDto[];
  onSave: (route: AiTaskRouteDto) => Promise<void>;
  onTest: (taskType: AiTaskType) => Promise<void>;
}) {
  const [isEnabled, setIsEnabled] = useState(route.isEnabled);
  const [primaryProviderId, setPrimaryProviderId] = useState(route.primaryProviderId ?? "");
  const [primaryModelId, setPrimaryModelId] = useState(route.primaryModelId ?? "");
  const [fallbackProviderId, setFallbackProviderId] = useState(
    route.fallbackOrder[0]?.providerId ?? "",
  );
  const [fallbackModelId, setFallbackModelId] = useState(route.fallbackOrder[0]?.modelId ?? "");

  const primaryModels =
    providers.find((p) => p.id === primaryProviderId)?.models.filter((m) => m.isEnabled) ?? [];
  const fallbackModels =
    providers.find((p) => p.id === fallbackProviderId)?.models.filter((m) => m.isEnabled) ?? [];

  return (
    <div className="list-item">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <strong>{TASK_LABELS[route.taskType]}</strong>
        <label className="row" style={{ alignItems: "center", gap: "0.35rem" }}>
          <input
            type="checkbox"
            checked={isEnabled}
            onChange={(e) => setIsEnabled(e.target.checked)}
          />
          <span>Enabled</span>
        </label>
      </div>
      <div className="grid-2" style={{ marginTop: "0.5rem" }}>
        <select
          className="input"
          value={primaryProviderId}
          onChange={(e) => {
            const nextId = e.target.value;
            setPrimaryProviderId(nextId);
            const prov = providers.find((p) => p.id === nextId);
            setPrimaryModelId(prov?.defaultModelId ?? prov?.models[0]?.modelId ?? "");
          }}
        >
          <option value="">Default active provider</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              Primary: {p.displayName}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={primaryModelId}
          onChange={(e) => setPrimaryModelId(e.target.value)}
        >
          <option value="">Select primary model</option>
          {primaryModels.map((m) => (
            <option key={m.id} value={m.modelId}>
              {m.modelId}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={fallbackProviderId}
          onChange={(e) => {
            const nextId = e.target.value;
            setFallbackProviderId(nextId);
            const prov = providers.find((p) => p.id === nextId);
            setFallbackModelId(prov?.defaultModelId ?? prov?.models[0]?.modelId ?? "");
          }}
        >
          <option value="">No fallback provider</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              Fallback 1: {p.displayName}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={fallbackModelId}
          onChange={(e) => setFallbackModelId(e.target.value)}
        >
          <option value="">Select fallback model</option>
          {fallbackModels.map((m) => (
            <option key={m.id} value={m.modelId}>
              {m.modelId}
            </option>
          ))}
        </select>
      </div>
      <div className="row" style={{ marginTop: "0.5rem" }}>
        <button
          type="button"
          className="btn"
          onClick={() =>
            onSave({
              taskType: route.taskType,
              isEnabled,
              primaryProviderId: primaryProviderId || null,
              primaryModelId: primaryModelId || null,
              fallbackOrder:
                fallbackProviderId && fallbackModelId
                  ? [{ providerId: fallbackProviderId, modelId: fallbackModelId }]
                  : [],
            })
          }
        >
          Save Route
        </button>
        <button type="button" className="btn btn--secondary" onClick={() => onTest(route.taskType)}>
          Test Task
        </button>
      </div>
    </div>
  );
}
