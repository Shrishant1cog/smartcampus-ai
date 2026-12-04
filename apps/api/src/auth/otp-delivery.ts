import type { OtpChannel } from "@smartcampus/contracts";

export interface SendOtpParams {
  readonly phoneE164: string;
  readonly channel: OtpChannel;
  readonly otp: string;
  readonly expiresInMinutes: number;
}

export class OtpDeliveryError extends Error {
  readonly reason: "not_configured" | "provider_error";

  constructor(reason: "not_configured" | "provider_error", message: string) {
    super(message);
    this.name = "OtpDeliveryError";
    this.reason = reason;
  }
}

/**
 * Port for delivering WhatsApp/SMS OTP codes.
 *
 * Isolates Meta WhatsApp Cloud API / SMS provider calls so tests run against a
 * deterministic fake without network calls and OTPs are never returned in HTTP
 * responses.
 */
export interface OtpDeliveryAdapter {
  sendOtp(params: SendOtpParams): Promise<void>;
}

export interface WhatsAppCloudOtpConfig {
  readonly accessToken: string;
  readonly phoneNumberId: string;
  readonly apiVersion?: string;
}

export class WhatsAppCloudOtpDeliveryAdapter implements OtpDeliveryAdapter {
  private readonly accessToken: string;
  private readonly phoneNumberId: string;
  private readonly apiVersion: string;

  constructor(config: WhatsAppCloudOtpConfig) {
    this.accessToken = config.accessToken;
    this.phoneNumberId = config.phoneNumberId;
    this.apiVersion = config.apiVersion ?? "v26.0";
  }

  async sendOtp(params: SendOtpParams): Promise<void> {
    if (params.channel !== "whatsapp") {
      throw new OtpDeliveryError("not_configured", "SMS delivery provider is not configured");
    }

    const endpoint = `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: params.phoneE164.replace(/^\+/, ""),
        type: "text",
        text: {
          body: `Your SmartCampus verification code is ${params.otp}. It expires in ${params.expiresInMinutes} minutes.`,
        },
      }),
    });

    if (!response.ok) {
      throw new OtpDeliveryError("provider_error", "Failed to deliver WhatsApp OTP");
    }
  }
}

export class UnconfiguredOtpDeliveryAdapter implements OtpDeliveryAdapter {
  async sendOtp(): Promise<void> {
    throw new OtpDeliveryError("not_configured", "OTP delivery provider is not configured");
  }
}

export class WhatsAppTransportOtpDeliveryAdapter implements OtpDeliveryAdapter {
  private readonly primary: {
    sendText(toE164: string, body: string): Promise<{ delivered: boolean }>;
  };
  private readonly fallback?: OtpDeliveryAdapter;

  constructor(
    primary: { sendText(toE164: string, body: string): Promise<{ delivered: boolean }> },
    fallback?: OtpDeliveryAdapter,
  ) {
    this.primary = primary;
    this.fallback = fallback;
  }

  async sendOtp(params: SendOtpParams): Promise<void> {
    if (params.channel !== "whatsapp") {
      throw new OtpDeliveryError("not_configured", "SMS delivery provider is not configured");
    }
    const body = `Your SmartCampus verification code is ${params.otp}. It expires in ${params.expiresInMinutes} minutes.`;
    const res = await this.primary.sendText(params.phoneE164, body);
    if (res.delivered) {
      return;
    }
    if (this.fallback) {
      await this.fallback.sendOtp(params);
      return;
    }
    throw new OtpDeliveryError(
      "not_configured",
      "WhatsApp QR session is not connected yet. Ask an administrator to connect WhatsApp in Admin -> WhatsApp Bot.",
    );
  }
}
