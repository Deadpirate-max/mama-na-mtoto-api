const pool = require("../db/pool");
const { sendSms } = require("../services/smsService");
const { decrypt } = require("../utils/encryption"); // Needed to read the phone number

const escalateUnacknowledgedAlerts = async () => {
  try {
    // 1. Find unacknowledged critical alerts > 30 mins old
    const { rows } = await pool.query(`
      SELECT a.id, a.symptom, m.facility_code 
      FROM alerts a
      JOIN mothers m ON a.mother_id = m.id
      WHERE a.status = 'open' 
      AND a.severity = 'critical' 
      AND a.fired_at < NOW() - INTERVAL '30 minutes'
      AND (a.outcome IS NULL OR a.outcome != 'escalated_to_admin')
    `);

    if (rows.length > 0) {
      console.log(
        `🔍 [ESCALATION JOB] Found ${rows.length} unacknowledged critical alert(s).`,
      );
    }

    for (const alert of rows) {
      console.log(
        `🚨 ESCALATION: Alert ${alert.id} unacknowledged. Notifying Admin for ${alert.facility_code}`,
      );

      // 2. Find the Facility Admin for this facility
      const adminRes = await pool.query(
        `SELECT phone FROM nurses WHERE facility_code = $1 AND role = 'facility_admin' LIMIT 1`,
        [alert.facility_code],
      );

      if (adminRes.rows.length > 0) {
        try {
          const adminPhone = decrypt(adminRes.rows[0].phone);
          const smsMessage = `URGENT: A critical alert for symptom "${alert.symptom}" at ${alert.facility_code} has been ignored for 30 minutes. Please log in to the dashboard immediately.`;
          await sendSms(adminPhone, smsMessage);
        } catch (decryptError) {
          console.error(
            "❌ Failed to decrypt admin phone for escalation:",
            decryptError.message,
          );
        }
      } else {
        console.warn(
          `⚠️ No facility admin found for facility ${alert.facility_code}`,
        );
      }

      // 3. Mark as escalated so we don't send it again
      await pool.query(
        `UPDATE alerts SET outcome = 'escalated_to_admin' WHERE id = $1`,
        [alert.id],
      );
    }
  } catch (err) {
    console.error("Escalation job failed:", err);
  }
};

// Run every 5 minutes
setInterval(escalateUnacknowledgedAlerts, 5 * 60 * 1000);

module.exports = escalateUnacknowledgedAlerts;
