const pool = require("../db/pool");
const { ApiError, errorCodes } = require("../utils/ApiError");
const { asyncHandler } = require("../utils/asyncHandler");
const { encrypt, decrypt, hashForSearch } = require("../utils/encryption");
const { sendPushToFacilityAdmin } = require("../services/pushService");
const { sendSms } = require("../services/smsService");

// ── Phone normalization helper (needed by getAllAlertsForMother) ──────────
const normalizePhone = (phone) => {
  if (!phone) return phone;
  let p = phone.toString().replace(/\D/g, "");
  if (p.startsWith("254")) {
    // Already has country code
  } else if (p.startsWith("0")) {
    p = "254" + p.substring(1);
  } else if (p.length === 9 && (p.startsWith("7") || p.startsWith("1"))) {
    p = "254" + p;
  }
  if (p.length === 12) return "+" + p;
  if (!phone.startsWith("+")) return "+" + phone;
  return phone;
};
// Initialize AT once — used for both SMS and WhatsApp
let sms = null;
try {
  const AT = AfricasTalking({
    apiKey: process.env.AT_API_KEY,
    username: process.env.AT_USERNAME,
  });
  sms = AT.SMS;
} catch (e) {
  console.warn("⚠️ Africa's Talking not initialized. Check .env variables.");
}

// ── Send WhatsApp Alert via Africa's Talking ───────────────────────────────
const sendWhatsAppAlert = async (phone, alertData) => {
  const { motherName, symptom, severity, riskLevel, recommendation } =
    alertData;

  if (!process.env.AT_WHATSAPP_PRODUCT_ID) {
    console.log("⚠️ WhatsApp skipped — AT_WHATSAPP_PRODUCT_ID not set");
    return false;
  }

  const normalizedPhone = phone.startsWith("+") ? phone.slice(1) : phone;

  const message =
    `🚨 *MAMA NA MTOTO+ ALERT*\n\n` +
    `*Patient:* ${motherName}\n` +
    `*Symptom:* ${symptom}\n` +
    `*Severity:* ${severity?.toUpperCase()}\n` +
    `*Risk Level:* ${(riskLevel || "unknown").toUpperCase()}\n\n` +
    `*Recommended action:*\n${recommendation || "Assess mother immediately."}\n\n` +
    `_Please respond immediately._\n` +
    `_Mama na Mtoto+ — PPH Foundation_`;

  try {
    const response = await fetch(
      "https://api.africastalking.com/version1/messaging/whatsapp",
      {
        method: "POST",
        headers: {
          apiKey: process.env.AT_API_KEY,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          username: process.env.AT_USERNAME,
          productId: process.env.AT_WHATSAPP_PRODUCT_ID,
          channel: "whatsapp",
          to: normalizedPhone,
          message: { type: "text", text: { body: message } },
        }),
      },
    );

    if (!response.ok) {
      const err = await response.text();
      console.warn(
        `⚠️ WhatsApp failed (${response.status}):`,
        err.slice(0, 200),
      );
      return false;
    }

    console.log(`✅ WhatsApp alert sent to ${phone}`);
    return true;
  } catch (error) {
    console.warn(`⚠️ WhatsApp error for ${phone}:`, error.message);
    return false;
  }
};

// ── Test SMS sender ────────────────────────────────────────────────────────
const sendTestSMS = async (phone, message) => {
  if (!sms) return { success: false, error: "AT not initialized" };
  try {
    const response = await sms.send({ to: [phone], message });
    return { success: true, data: response };
  } catch (error) {
    console.error("❌ AT Send Error:", error.message);
    return { success: false, error: error.message };
  }
};

const testSendSms = asyncHandler(async (req, res) => {
  const { phone, message } = req.body;
  if (!phone || !message) {
    throw new ApiError(400, "phone and message are required");
  }
  const result = await sendTestSMS(phone, message);
  res.json(result);
});
// ── Create Danger Alert ────────────────────────────────────────────────────
const createDangerAlert = asyncHandler(async (req, res) => {
  const { phone, message, severity, alert_type, client_op_id } = req.body;

  try {
    const normalizedPhone = normalizePhone(phone);
    const phoneHash = hashForSearch(phone);
    const { rows } = await pool.query(
      `SELECT m.id, m.name, m.nurse_name, m.nurse_phone,
       COALESCE(m.partner_name, '') as partner_name,
       COALESCE(m.partner_phone, '') as partner_phone,
       COALESCE(m.facility_name, '') as facility_name,
       COALESCE(m.facility_code, '') as facility_code
        FROM mothers m
        WHERE m.phone_hash = $1`,
      [phoneHash],
    );

    const mother = rows[0];

    if (!mother) {
      return res.json({
        success: true,
        warning:
          "Mother profile not found in database — alert logged locally only",
        sms_sent: false,
      });
    }

    const decryptedMotherName = decrypt(mother.name);
    const decryptedNursePhone = mother.nurse_phone
      ? normalizePhone(decrypt(mother.nurse_phone))
      : null;
    const decryptedPartnerPhone = mother.partner_phone
      ? normalizePhone(decrypt(mother.partner_phone))
      : null;

    // 1. SAVE TO DATABASE FIRST
    const insertRes = await pool.query(
      `INSERT INTO alerts
       (mother_id, mother_phone, symptom, severity, alert_type, nurse_phone, partner_phone, sms_sent, status, fired_at, client_op_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(), $10)
       ON CONFLICT (client_op_id) DO NOTHING
       RETURNING id`,
      [
        mother.id,
        encrypt(phone),
        message,
        severity,
        alert_type,
        mother.nurse_phone,
        mother.partner_phone,
        false,
        "open",
        client_op_id || null,
      ],
    );
    // Check if the insert was successful or if it was a duplicate
    const isDuplicate = insertRes.rows.length === 0;
    if (isDuplicate) {
      console.log(
        `⚠️ Duplicate alert detected (op_id: ${client_op_id}). Skipping notifications.`,
      );
      return res.json({ success: true, message: "Alert already processed" });
    }

    // 2. SEND NOTIFICATIONS
    const recipients = [];
    if (decryptedNursePhone && decryptedNursePhone.length > 8)
      recipients.push(decryptedNursePhone);
    if (decryptedPartnerPhone && decryptedPartnerPhone.length > 8)
      recipients.push(decryptedPartnerPhone);

    let smsSent = false;

    if (recipients.length > 0) {
      const smsText =
        `MAMA NA MTOTO+ ALERT 🚨\n` +
        `Patient: ${decryptedMotherName || phone}\n` +
        `Symptom: ${message}\n` +
        `Severity: ${severity?.toUpperCase()}\n` +
        `Please respond IMMEDIATELY.\n`;

      for (const recipient of recipients) {
        await sendSms(recipient, smsText);
      }
      smsSent = true;

      // Update the alert to show SMS was sent
      await pool.query("UPDATE alerts SET sms_sent = TRUE WHERE id = $1", [
        insertRes.rows[0].id,
      ]);
    }

    // 3. WHATSAPP & PUSH
    if (decryptedNursePhone) {
      sendWhatsAppAlert(decryptedNursePhone, {
        motherName: decryptedMotherName || phone,
        symptom: message,
        severity: severity || "critical",
        riskLevel: "high",
        recommendation:
          severity === "critical"
            ? "Call mother immediately and prepare for referral."
            : "Follow up within 1 hour.",
      });
    }

    if (severity === "critical") {
      sendPushToFacilityAdmin(
        mother.facility_code,
        "🚨 CRITICAL ALERT",
        `Mother ${decryptedMotherName} reported: ${message}`,
        "/alerts",
      );
    }

    res.json({
      success: true,
      sms_sent: smsSent,
      recipients_notified: recipients.length,
      warning:
        recipients.length === 0
          ? "No nurse or partner phone on file — alert saved locally"
          : null,
    });
  } catch (error) {
    console.error("Alert error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ── Get All Alerts (Enforces Facility Isolation) ───────────────────────────
const getAllAlerts = async (req, res) => {
  try {
    let query = `
      SELECT a.*, m.name as mother_name 
      FROM alerts a
      LEFT JOIN mothers m ON a.mother_id = m.id
      WHERE 1=1
    `;
    const params = [];

    //  ENFORCE FACILITY ISOLATION
    if (req.facilityFilter) {
      query += " AND m.facility_code = $1";
      params.push(req.facilityFilter);
    }

    // ENFORCE NURSE ISOLATION
    if (req.nurse.role === "nurse") {
      query += ` AND m.nurse_id = $${params.length + 1}`;
      params.push(req.nurse.id);
    }

    query +=
      " ORDER BY COALESCE(a.fired_at, a.created_at, NOW()) DESC LIMIT 100";

    const alertsResult = await pool.query(query, params);

    //  DECRYPT PII BEFORE SENDING TO DASHBOARD
    const alerts = alertsResult.rows.map((alert) => ({
      id: alert.id,
      motherId: alert.mother_id,
      motherPhone: alert.mother_phone ? decrypt(alert.mother_phone) : null,
      motherName: alert.mother_name ? decrypt(alert.mother_name) : null,
      symptom: alert.symptom,
      dangerSign: alert.symptom,
      message: alert.message || alert.symptom,
      severity: alert.severity,
      status: alert.status,
      outcome: alert.outcome,
      alertType: alert.alert_type,
      nursePhone: alert.nurse_phone ? decrypt(alert.nurse_phone) : null,
      partnerPhone: alert.partner_phone ? decrypt(alert.partner_phone) : null,
      smsSent: alert.sms_sent,
      firedAt: alert.fired_at,
      createdAt: alert.created_at,
      acknowledgedAt: alert.acknowledged_at,
      resolvedAt: alert.resolved_at,
    }));

    res.status(200).json({ success: true, data: alerts });
  } catch (error) {
    console.error("getAllAlerts error:", error.message);
    res.status(500).json({ success: false, error: error.message });
  }
};

// ── Update Alert Status ────────────────────────────────────────────────────
const updateAlert = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, outcome } = req.body;

    if (!["open", "acknowledged", "resolved"].includes(status)) {
      return res.status(400).json({ success: false, error: "Invalid status." });
    }

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(id)) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid alert ID format" });
    }

    //  Ensure the alert belongs to the nurse's facility
    if (req.facilityFilter) {
      const { rows } = await pool.query(
        `SELECT m.facility_code FROM alerts a JOIN mothers m ON a.mother_id = m.id WHERE a.id = $1`,
        [id],
      );
      if (rows.length === 0 || rows[0].facility_code !== req.facilityFilter) {
        return res
          .status(403)
          .json({ success: false, error: "Unauthorized to update this alert" });
      }
    }

    const acknowledgedAt = status === "acknowledged" ? new Date() : null;
    const resolvedAt = status === "resolved" ? new Date() : null;

    const result = await pool.query(
      `UPDATE alerts
     SET status          = $1,
         outcome         = COALESCE($2, outcome),
         acknowledged_at = COALESCE($3, acknowledged_at),
         resolved_at     = COALESCE($4, resolved_at)
   WHERE id = $5
   RETURNING *`,
      [status, outcome || null, acknowledgedAt, resolvedAt, id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Alert not found" });
    }

    const alert = result.rows[0];

    if (status === "acknowledged") {
      await pool.query(
        `UPDATE alerts SET acknowledged_at = NOW() WHERE id = $1`,
        [id],
      );
    }

    res.json({ success: true, data: alert });
  } catch (error) {
    console.error("updateAlert error:", error.message);
    res.status(500).json({ success: false, error: error.message });
  }
};
const getAllAlertsForMother = asyncHandler(async (req, res) => {
  const { phone } = req.params;
  const normalizedPhone = normalizePhone(phone);
  const phoneHash = hashForSearch(normalizedPhone);

  const motherRes = await pool.query(
    "SELECT id FROM mothers WHERE phone_hash = $1",
    [phoneHash],
  );
  if (motherRes.rows.length === 0) {
    return res.json({ success: true, data: [] });
  }

  const motherId = motherRes.rows[0].id;

  const alertsRes = await pool.query(
    "SELECT * FROM alerts WHERE mother_id = $1 ORDER BY created_at DESC LIMIT 20",
    [motherId],
  );

  //  Decrypt phone numbers before sending back to the app
  const alerts = alertsRes.rows.map((a) => ({
    id: a.id,
    motherId: a.mother_id,
    symptom: a.symptom,
    message: a.message || a.symptom,
    severity: a.severity,
    status: a.status,
    alertType: a.alert_type,
    smsSent: a.sms_sent,
    firedAt: a.fired_at,
    createdAt: a.created_at,
  }));

  res.json({ success: true, data: alerts });
});

module.exports = {
  createDangerAlert,
  getAllAlerts,
  updateAlert,
  testSendSms,
  sendWhatsAppAlert,
  sendTestSMS,
  getAllAlertsForMother,
};
