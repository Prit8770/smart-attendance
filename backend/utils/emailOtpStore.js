const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { supabase } = require('../db');

const OTP_SETTINGS_KEY = 'staff_settings_otp_map';
const otpMapFilePath = path.join(__dirname, '../data/staff_settings_otp.json');
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 45 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const DB_SYNC_RETRY_MS = 30 * 1000;

const loadLocalOtpMap = () => {
  try {
    if (fs.existsSync(otpMapFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(otpMapFilePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {}
  return {};
};

let otpCache = loadLocalOtpMap();
let dbLoaded = false;
let lastDbSyncAttemptAt = 0;
let inFlightLoad = null;

const saveLocalOtpMap = () => {
  try {
    const dir = path.dirname(otpMapFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(otpMapFilePath, JSON.stringify(otpCache, null, 2), 'utf8');
  } catch (e) {}
};

const pruneExpiredOtps = () => {
  const now = Date.now();
  let changed = false;
  for (const [key, entry] of Object.entries(otpCache)) {
    if (!entry || typeof entry !== 'object' || !entry.expiresAt || Number(entry.expiresAt) <= now) {
      delete otpCache[key];
      changed = true;
    }
  }
  if (changed) saveLocalOtpMap();
};

const ensureOtpStoreLoaded = async () => {
  if (dbLoaded) return;
  const now = Date.now();
  if (inFlightLoad) return inFlightLoad;
  if (lastDbSyncAttemptAt && (now - lastDbSyncAttemptAt) < DB_SYNC_RETRY_MS) return;

  lastDbSyncAttemptAt = now;
  inFlightLoad = (async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', OTP_SETTINGS_KEY)
        .maybeSingle();

      if (!error && data && data.value) {
        const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [key, entry] of Object.entries(parsed)) {
            if (!entry || typeof entry !== 'object') continue;
            const localEntry = otpCache[key];
            if (!localEntry || Number(entry.sentAt || 0) > Number(localEntry.sentAt || 0)) {
              otpCache[key] = entry;
            }
          }
        }
        pruneExpiredOtps();
        dbLoaded = true;
      } else if (!error) {
        dbLoaded = true;
      }
    } catch (e) {
      // Fall back to local cache and retry later on transient errors
    } finally {
      inFlightLoad = null;
    }
  })();

  return inFlightLoad;
};

const persistOtpStore = async () => {
  pruneExpiredOtps();
  saveLocalOtpMap();
  try {
    await supabase
      .from('settings')
      .upsert(
        { key: OTP_SETTINGS_KEY, value: JSON.stringify(otpCache) },
        { onConflict: 'key' }
      );
  } catch (e) {
    // Local cache preserves OTP if DB write is unavailable
  }
};

const hashOtpValue = (otp, subjectKey, purpose) => {
  const secretSalt = process.env.JWT_SECRET || '';
  return crypto
    .createHash('sha256')
    .update(`${String(subjectKey)}|${String(purpose)}|${String(otp).trim()}|${secretSalt}`)
    .digest('hex');
};

const maskEmailAddress = (email) => {
  const clean = String(email || '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 1) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visiblePrefix = local.slice(0, Math.min(2, local.length));
  return `${visiblePrefix}${'*'.repeat(Math.max(local.length - visiblePrefix.length, 3))}@${domain}`;
};

/** Sends a transactional verification email using the Brevo REST API. */
const sendBrevoEmail = async ({ toEmail, toName, subject, htmlContent, textContent }) => {
  if (!String(process.env.BREVO_API_KEY || '').trim() || !String(process.env.BREVO_SENDER_EMAIL || '').trim()) {
    const localEnvPath = path.join(__dirname, '../.env.local');
    if (fs.existsSync(localEnvPath)) {
      dotenv.config({ path: localEnvPath, override: false });
    }
  }

  const apiKey = String(process.env.BREVO_API_KEY || '').trim();
  const senderEmail = String(process.env.BREVO_SENDER_EMAIL || '').trim();
  const senderName = String(process.env.BREVO_SENDER_NAME || 'Smart Attendance').trim();

  if (!apiKey || !senderEmail) {
    const err = new Error('Email OTP service is not configured. Please add BREVO_API_KEY and BREVO_SENDER_EMAIL to backend environment variables.');
    err.statusCode = 503;
    throw err;
  }

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-key': apiKey,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email: String(toEmail).trim(), name: String(toName || toEmail).trim() }],
      subject,
      htmlContent,
      textContent
    })
  });

  let respData = null;
  try {
    respData = await response.json();
  } catch (e) {}

  if (!response.ok) {
    const brevoMsg = respData?.message || respData?.code || `HTTP ${response.status}`;
    console.error('Brevo email delivery error:', response.status, brevoMsg);
    const err = new Error(`Failed to send verification email (${brevoMsg}). Please verify your Brevo API key and verified sender email.`);
    err.statusCode = 502;
    throw err;
  }

  return respData;
};

const escapeHtml = (val) => String(val || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

/** Generates, stores, and emails a single-use 4-digit OTP to the account's current email. */
const issueSettingsOtp = async ({
  subjectKey,
  purpose,
  targetEmail,
  recipientName,
  pendingEmail = '',
  pendingPhone = ''
}) => {
  await ensureOtpStoreLoaded();
  pruneExpiredOtps();

  const storeKey = `${subjectKey}:${purpose}`;
  const now = Date.now();
  const existing = otpCache[storeKey];

  if (existing && existing.sentAt && (now - Number(existing.sentAt)) < OTP_RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - Number(existing.sentAt))) / 1000);
    const err = new Error(`Please wait ${waitSec} seconds before requesting another OTP.`);
    err.statusCode = 429;
    err.retryAfterSeconds = waitSec;
    throw err;
  }

  const otpCode = String(crypto.randomInt(1000, 10000));
  const cleanPendingEmail = String(pendingEmail || '').trim().toLowerCase();
  const cleanPendingPhone = String(pendingPhone || '').trim();

  otpCache[storeKey] = {
    otpHash: hashOtpValue(otpCode, subjectKey, purpose),
    targetEmail: String(targetEmail).trim().toLowerCase(),
    pendingEmail: cleanPendingEmail,
    pendingPhone: cleanPendingPhone,
    attempts: 0,
    sentAt: now,
    expiresAt: now + OTP_EXPIRY_MS
  };
  await persistOtpStore();

  const isEmailChange = purpose === 'email_change';
  const isPhoneChange = purpose === 'phone_change';
  const actionLabel = isEmailChange
    ? 'Email Address Change'
    : isPhoneChange
      ? 'Phone Number Change'
      : (purpose === 'password_reset' ? 'Password Reset' : 'Password Change');
  const safeName = escapeHtml(recipientName || 'User');
  const safePending = escapeHtml(cleanPendingEmail);
  const safePendingPhone = escapeHtml(cleanPendingPhone);

  const htmlContent = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
      <h2 style="margin: 0 0 12px; color: #0f172a;">${actionLabel} Verification</h2>
      <p style="color: #334155; font-size: 14px; line-height: 1.6;">
        Hello <strong>${safeName}</strong>,<br/>
        Use the 4-digit verification code below to confirm your <strong>${actionLabel.toLowerCase()}</strong> in Smart Attendance Settings.
        ${isEmailChange && safePending ? `<br/><br/>Requested new email: <strong>${safePending}</strong>` : ''}
        ${isPhoneChange && safePendingPhone ? `<br/><br/>Requested new phone number: <strong>${safePendingPhone}</strong>` : ''}
      </p>
      <div style="margin: 22px 0; padding: 16px; text-align: center; background: #f1f5f9; border-radius: 10px; letter-spacing: 8px; font-size: 30px; font-weight: 800; color: #1e40af;">
        ${otpCode}
      </div>
      <p style="color: #64748b; font-size: 12px; line-height: 1.5; margin: 0;">
        This OTP expires in 10 minutes and can only be used once. If you did not request this change, ignore this email and secure your password immediately.
      </p>
    </div>
  `;

  const textContent = `${actionLabel} Verification\n\nHello ${recipientName || 'User'},\nYour Smart Attendance OTP is: ${otpCode}\n${isEmailChange && cleanPendingEmail ? `Requested new email: ${cleanPendingEmail}\n` : ''}${isPhoneChange && cleanPendingPhone ? `Requested new phone: ${cleanPendingPhone}\n` : ''}This OTP expires in 10 minutes.`;

  try {
    await sendBrevoEmail({
      toEmail: targetEmail,
      toName: recipientName,
      subject: `Smart Attendance: ${actionLabel} OTP (${otpCode})`,
      htmlContent,
      textContent
    });
  } catch (sendErr) {
    // Roll back OTP slot if mail provider fails so the user can retry immediately
    delete otpCache[storeKey];
    await persistOtpStore();
    throw sendErr;
  }

  return {
    sentTo: maskEmailAddress(targetEmail),
    expiresInSeconds: Math.floor(OTP_EXPIRY_MS / 1000),
    cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000)
  };
};

/** Verifies and consumes a pending single-use OTP for the given subject and purpose. */
const verifyAndConsumeSettingsOtp = async ({
  subjectKey,
  purpose,
  otp,
  expectedPendingEmail = '',
  expectedPendingPhone = ''
}) => {
  await ensureOtpStoreLoaded();
  pruneExpiredOtps();

  const storeKey = `${subjectKey}:${purpose}`;
  const entry = otpCache[storeKey];

  if (!entry || !entry.expiresAt || Number(entry.expiresAt) <= Date.now()) {
    if (entry) {
      delete otpCache[storeKey];
      await persistOtpStore();
    }
    return {
      ok: false,
      error: 'Verification OTP has expired or was not requested. Please request a new OTP.'
    };
  }

  const cleanOtp = String(otp || '').trim();
  if (!/^\d{4}$/.test(cleanOtp)) {
    return {
      ok: false,
      error: 'Please enter the valid 4-digit OTP sent to your Gmail.'
    };
  }

  if (purpose === 'email_change') {
    const cleanExpected = String(expectedPendingEmail || '').trim().toLowerCase();
    if (!entry.pendingEmail || entry.pendingEmail !== cleanExpected) {
      return {
        ok: false,
        error: 'The new email address does not match the OTP request. Please request a new OTP.'
      };
    }
  }

  if (purpose === 'phone_change') {
    const cleanExpectedPhone = String(expectedPendingPhone || '').trim();
    if (!entry.pendingPhone || entry.pendingPhone !== cleanExpectedPhone) {
      return {
        ok: false,
        error: 'The new phone number does not match the OTP request. Please request a new OTP.'
      };
    }
  }

  const providedHash = Buffer.from(hashOtpValue(cleanOtp, subjectKey, purpose), 'utf8');
  const expectedHash = Buffer.from(String(entry.otpHash || ''), 'utf8');
  const matches = providedHash.length === expectedHash.length && crypto.timingSafeEqual(providedHash, expectedHash);

  if (!matches) {
    entry.attempts = Number(entry.attempts || 0) + 1;
    if (entry.attempts >= OTP_MAX_ATTEMPTS) {
      delete otpCache[storeKey];
      await persistOtpStore();
      return {
        ok: false,
        error: 'Too many wrong OTP attempts. Please request a new OTP.'
      };
    }
    await persistOtpStore();
    const remaining = OTP_MAX_ATTEMPTS - entry.attempts;
    return {
      ok: false,
      error: `Invalid OTP code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
    };
  }

  delete otpCache[storeKey];
  await persistOtpStore();
  return {
    ok: true,
    targetEmail: entry.targetEmail
  };
};

module.exports = {
  maskEmailAddress,
  issueSettingsOtp,
  verifyAndConsumeSettingsOtp
};
