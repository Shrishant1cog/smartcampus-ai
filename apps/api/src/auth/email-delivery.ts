import nodemailer, { type Transporter } from "nodemailer";
import type { SmtpConfig } from "@smartcampus/config";

export interface SendPasswordResetEmailParams {
  readonly to: string;
  readonly name: string;
  readonly resetUrl: string;
  readonly expiresInMinutes: number;
}

export interface EmailDeliveryAdapter {
  sendPasswordResetEmail(params: SendPasswordResetEmailParams): Promise<void>;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildResetEmailHtml(params: SendPasswordResetEmailParams): string {
  const safeName = escapeHtml(params.name);
  const safeUrl = escapeHtml(params.resetUrl);
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8f9fa;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#202124;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #dadce0;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:28px 32px;">
          <div style="font-size:18px;font-weight:600;color:#1a73e8;margin-bottom:12px;">SmartCampus AI</div>
          <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#202124;">Verify &amp; reset your password</h1>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#5f6368;">
            Hi ${safeName}, we received a request to set or reset the password for your SmartCampus AI account.
            Click the button below to verify your email and choose a new password in your browser.
          </p>
          <div style="margin:24px 0;">
            <a href="${safeUrl}" style="display:inline-block;background:#1a73e8;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;">
              Verify &amp; Reset Password
            </a>
          </div>
          <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:#5f6368;">
            This verification link expires in ${params.expiresInMinutes} minutes and can only be used once.
          </p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#80868b;word-break:break-all;">
            If the button does not work, open this link in your browser:<br />
            <a href="${safeUrl}" style="color:#1a73e8;">${safeUrl}</a>
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export class SmtpEmailDeliveryAdapter implements EmailDeliveryAdapter {
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: SmtpConfig) {
    this.from = config.from;
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.pass,
      },
    });
  }

  async sendPasswordResetEmail(params: SendPasswordResetEmailParams): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: params.to,
      subject: "Verify & reset your SmartCampus AI password",
      text: `Hi ${params.name},\n\nOpen this link in your browser to verify and reset your password (expires in ${params.expiresInMinutes} minutes):\n${params.resetUrl}\n`,
      html: buildResetEmailHtml(params),
    });
  }
}

export class ConsoleFallbackEmailDeliveryAdapter implements EmailDeliveryAdapter {
  async sendPasswordResetEmail(params: SendPasswordResetEmailParams): Promise<void> {
    // SMTP is not configured in local development; log the verification URL cleanly to the server console.
    console.info(
      `[SmartCampus Mail Fallback] Password reset requested for ${params.to}. Verification URL (expires in ${params.expiresInMinutes}m): ${params.resetUrl}`,
    );
  }
}
