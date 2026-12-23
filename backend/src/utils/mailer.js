import nodemailer from "nodemailer";

// MAIL_FROM: "App Name <noreply@x.com>" অথবা শুধু "noreply@x.com"
const parseFrom = () => {
  const raw = process.env.MAIL_FROM || process.env.SMTP_USER || "";
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || undefined, address: m[2].trim() };
  return { name: process.env.APP_NAME || undefined, address: raw.trim() };
};

let transporter = null;
const getTransporter = () => {
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT) || 587;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  return transporter;
};

const sendViaSmtp = async ({ to, subject, text, html }) => {
  await getTransporter().sendMail({
    from: parseFrom(),
    to,
    subject,
    text,
    html,
  });
};

// ZeptoMail HTTP API (Render free-এর মতো যেখানে SMTP পোর্ট বন্ধ, সেখানেও চলে)
const sendViaZeptoMail = async ({ to, subject, text, html }) => {
  const token = process.env.ZEPTOMAIL_TOKEN;
  if (!token) throw new Error("ZEPTOMAIL_TOKEN not set");

  const from = parseFrom();
  const res = await fetch(
    process.env.ZEPTOMAIL_URL || "https://api.zeptomail.com/v1.1/email",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: token.startsWith("Zoho-enczapikey")
          ? token
          : `Zoho-enczapikey ${token}`,
      },
      body: JSON.stringify({
        from: { address: from.address, name: from.name },
        to: [{ email_address: { address: to } }],
        subject,
        textbody: text,
        htmlbody: html,
      }),
      signal: AbortSignal.timeout(10000),
    },
  );

  if (!res.ok) {
    throw new Error(`ZeptoMail ${res.status}: ${await res.text()}`);
  }
};

export const sendMail = async (mail) => {
  const provider = (process.env.MAIL_PROVIDER || "smtp").toLowerCase();
  if (provider === "zeptomail") return sendViaZeptoMail(mail);
  return sendViaSmtp(mail);
};
