import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import {
  decryptAiSecret,
  encryptAiSecret,
  maskAiSecret,
  validateProviderBaseUrl,
} from "./ai-crypto.js";

describe("ai-crypto", () => {
  it("encrypts and decrypts API keys with AES-256-GCM and masks them", () => {
    const masterKey = crypto.randomBytes(32);
    const plaintext = "gsk_example_secret_token_987654";
    const encrypted = encryptAiSecret(plaintext, masterKey);

    assert.equal(encrypted.startsWith("v1:"), true);
    assert.equal(encrypted.includes(plaintext), false);
    assert.equal(decryptAiSecret(encrypted, masterKey), plaintext);
    assert.equal(maskAiSecret(plaintext), "gsk_••••7654");
  });

  it("blocks SSRF/metadata/http URLs and gates local Ollama behind AI_ALLOW_LOCAL_OLLAMA", () => {
    assert.equal(
      validateProviderBaseUrl("https://api.groq.com/openai/v1/", { providerType: "groq" }),
      "https://api.groq.com/openai/v1",
    );
    assert.throws(
      () =>
        validateProviderBaseUrl("http://api.groq.com/openai/v1", { providerType: "custom_openai" }),
      /HTTPS/i,
    );
    assert.throws(
      () =>
        validateProviderBaseUrl("https://169.254.169.254/latest/meta-data", {
          providerType: "custom_openai",
        }),
      /private or metadata/i,
    );
    assert.throws(
      () =>
        validateProviderBaseUrl("http://127.0.0.1:11434/v1", {
          providerType: "ollama",
          allowLocalOllama: false,
        }),
      /AI_ALLOW_LOCAL_OLLAMA/i,
    );
    assert.equal(
      validateProviderBaseUrl("http://127.0.0.1:11434/v1", {
        providerType: "ollama",
        allowLocalOllama: true,
      }),
      "http://127.0.0.1:11434/v1",
    );
  });
});
