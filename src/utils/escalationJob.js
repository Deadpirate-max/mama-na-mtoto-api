const pool = require("../db/pool");

const escalateUnacknowledgedAlerts = async () => {
  console.log("⏱️ [ESCALATION JOB] Running check for unacknowledged alerts...");

  try {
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
        `🚨 ESCALATION: Alert ${alert.id} unacknowledged for 1 min. Escalating...`,
      );
      await pool.query(
        `UPDATE alerts SET outcome = 'escalated_to_admin' WHERE id = $1`,
        [alert.id],
      );
    }
  } catch (err) {
    console.error("Escalation job failed:", err);
  }
};

setInterval(escalateUnacknowledgedAlerts, 5 * 60 * 1000);

module.exports = escalateUnacknowledgedAlerts;
