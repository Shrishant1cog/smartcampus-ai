import { createHash, randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

export interface PkcePair {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
}

/** Generate a PKCE code_verifier and S256 code_challenge (RFC 7636). */
export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  return { codeVerifier, codeChallenge };
}

export interface VerifiedGoogleIdentity {
  readonly googleId: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: string;
  readonly photoUrl: string | null;
}

export type OAuthFailureReason =
  "invalid_token" | "unverified_email" | "provider_error" | "not_configured";

export class OAuthProviderError extends Error {
  readonly reason: OAuthFailureReason;

  constructor(reason: OAuthFailureReason, message: string) {
    super(message);
    this.name = "OAuthProviderError";
    this.reason = reason;
  }
}

export interface BuildAuthUrlParams {
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
  readonly redirectUri: string;
}

export interface ExchangeCodeParams {
  readonly code: string;
  readonly codeVerifier: string;
  readonly expectedNonce: string;
  readonly redirectUri: string;
}

export interface VerifyNativeIdTokenParams {
  readonly idToken: string;
  readonly expectedNonce?: string;
}

/**
 * Port for Google OAuth 2.0 + OIDC verification.
 *
 * Isolates provider SDK/network calls behind a small interface so unit and
 * integration tests run against a deterministic fake without touching Google.
 */
export interface OAuthProviderAdapter {
  buildAuthorizationUrl(params: BuildAuthUrlParams): string;
  exchangeAndVerifyCode(params: ExchangeCodeParams): Promise<VerifiedGoogleIdentity>;
  verifyNativeIdToken(params: VerifyNativeIdTokenParams): Promise<VerifiedGoogleIdentity>;
}

const VALID_GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

export interface GoogleOAuthConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Optional additional client IDs (e.g. native iOS/Android public client IDs). */
  readonly additionalAudiences?: readonly string[];
}

export class GoogleOAuthProviderAdapter implements OAuthProviderAdapter {
  private readonly client: OAuth2Client;
  private readonly clientId: string;
  private readonly audiences: string[];

  constructor(config: GoogleOAuthConfig) {
    this.clientId = config.clientId;
    this.audiences = [config.clientId, ...(config.additionalAudiences ?? [])];
    this.client = new OAuth2Client(config.clientId, config.clientSecret);
  }

  buildAuthorizationUrl(params: BuildAuthUrlParams): string {
    return this.client.generateAuthUrl({
      access_type: "online",
      scope: ["openid", "email", "profile"],
      redirect_uri: params.redirectUri,
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.codeChallenge,
      code_challenge_method: "S256" as never,
      prompt: "select_account",
    });
  }

  async exchangeAndVerifyCode(params: ExchangeCodeParams): Promise<VerifiedGoogleIdentity> {
    let idToken: string | undefined;
    try {
      const { tokens } = await this.client.getToken({
        code: params.code,
        codeVerifier: params.codeVerifier,
        redirect_uri: params.redirectUri,
      });
      idToken = tokens.id_token ?? undefined;
    } catch {
      throw new OAuthProviderError("provider_error", "Failed to exchange Google OAuth code");
    }

    if (idToken === undefined) {
      throw new OAuthProviderError("invalid_token", "Google did not return an ID token");
    }

    return this.verifyIdToken(idToken, params.expectedNonce, [this.clientId]);
  }

  async verifyNativeIdToken(params: VerifyNativeIdTokenParams): Promise<VerifiedGoogleIdentity> {
    return this.verifyIdToken(params.idToken, params.expectedNonce, this.audiences);
  }

  private async verifyIdToken(
    idToken: string,
    expectedNonce: string | undefined,
    audiences: string[],
  ): Promise<VerifiedGoogleIdentity> {
    let payload:
      | {
          sub?: string;
          email?: string;
          email_verified?: boolean;
          name?: string;
          picture?: string;
          iss?: string;
          nonce?: string;
        }
      | undefined;

    try {
      const ticket = await this.client.verifyIdToken({
        idToken,
        audience: audiences,
      });
      payload = ticket.getPayload();
    } catch {
      throw new OAuthProviderError("invalid_token", "Invalid or expired Google ID token");
    }

    if (payload === undefined || payload.sub === undefined || payload.email === undefined) {
      throw new OAuthProviderError("invalid_token", "Google ID token is missing required claims");
    }

    if (payload.iss === undefined || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
      throw new OAuthProviderError("invalid_token", "Google ID token issuer is not valid");
    }

    if (expectedNonce !== undefined && payload.nonce !== expectedNonce) {
      throw new OAuthProviderError("invalid_token", "Google ID token nonce mismatch");
    }

    if (payload.email_verified !== true) {
      throw new OAuthProviderError("unverified_email", "Google email address is not verified");
    }

    return {
      googleId: payload.sub,
      email: payload.email.toLowerCase(),
      emailVerified: true,
      name: payload.name ?? payload.email,
      photoUrl: payload.picture ?? null,
    };
  }
}

/**
 * Fallback adapter when Google OAuth credentials are not configured (e.g.
 * local health-only startup without `.env`). Fails closed on any OAuth call.
 */
export class UnconfiguredOAuthProviderAdapter implements OAuthProviderAdapter {
  buildAuthorizationUrl(): string {
    throw new OAuthProviderError("not_configured", "Google OAuth is not configured");
  }

  async exchangeAndVerifyCode(): Promise<VerifiedGoogleIdentity> {
    throw new OAuthProviderError("not_configured", "Google OAuth is not configured");
  }

  async verifyNativeIdToken(): Promise<VerifiedGoogleIdentity> {
    throw new OAuthProviderError("not_configured", "Google OAuth is not configured");
  }
}
