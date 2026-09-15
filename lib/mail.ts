// Outbound mail for the portal. One job today -- the password-recovery link --
// so this is a transport and nothing else: no templates, no queue, no inbox.
//
// It sends through the estate's mailbox at OVH over SMTP, the way the CRM
// does (crm/web/src/lib/mail.ts), with the same MAIL_* variable names so one
// set of credentials configures both. There is no provider API and no OAuth:
// one address, one password, both from the environment. Server-only -- never
// import this from a client component.

import nodemailer from "nodemailer";

export type MailConfig = {
  address: string;
  password: string;
  user: string;
  fromName: string;
  smtpHost: string;
  smtpPort: number;
  smtpTls: boolean;
};

/**
 * Off unless the address and password are both present. Read at call time,
 * like lib/tools.ts and lib/google-auth.ts, because the standalone server gets
 * its environment from systemd, not from the build.
 */
export function mailConfig(): MailConfig | null {
  const address = process.env.MAIL_ADDRESS?.trim();
  const password = process.env.MAIL_PASSWORD;
  if (!address || !password) return null;

  return {
    address,
    password,
    // OVH logs in with the address itself; a host that uses a separate
    // username sets MAIL_USER.
    user: process.env.MAIL_USER?.trim() || address,
    fromName: process.env.MAIL_FROM_NAME?.trim() || "Skalable",
    // OVH's shared mail platform. Override for a mailbox hosted elsewhere.
    smtpHost: process.env.MAIL_SMTP_HOST?.trim() || "ssl0.ovh.net",
    smtpPort: Number(process.env.MAIL_SMTP_PORT) || 465,
    // TLS from the first byte. "0" means a plain connection, upgraded with
    // STARTTLS when the server offers it -- for a local relay or a test
    // server, never for OVH.
    smtpTls: process.env.MAIL_SMTP_TLS !== "0",
  };
}

export function mailEnabled(): boolean {
  return mailConfig() !== null;
}

export type OutgoingMail = {
  to: string;
  subject: string;
  text: string;
};

/**
 * Sends one plain-text message. Throws on any transport failure -- the caller
 * decides whether that is the visitor's problem or only the log's.
 *
 * A fresh transport per call rather than a pooled one: the portal sends a
 * handful of messages a month, and OVH drops idle sessions, so a stale socket
 * that looks open would be a worse failure than a slower send.
 */
export async function sendMail(mail: OutgoingMail): Promise<void> {
  const cfg = mailConfig();
  if (!cfg) throw new Error("MAIL_ADDRESS / MAIL_PASSWORD are not configured");

  const transport = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpTls,
    auth: { user: cfg.user, pass: cfg.password },
    connectionTimeout: 15_000,
  });

  await transport.sendMail({
    from: { name: cfg.fromName, address: cfg.address },
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
  });
}
