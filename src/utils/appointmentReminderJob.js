const pool = require("../db/pool");
const { sendSms } = require("../services/smsService");
const { decrypt } = require("../utils/encryption");

const sendAppointmentReminders = async () => {
  try {
    // Find visits where next_appointment is TOMORROW and reminder hasn't been sent
    const { rows } = await pool.query(`
      SELECT a.id, a.next_appointment, m.phone, m.name 
      FROM anc_visits a
      JOIN mothers m ON a.mother_id = m.id
      WHERE a.next_appointment = CURRENT_DATE + INTERVAL '1 day'
      AND a.reminder_sent = FALSE
      AND m.deleted_at IS NULL
    `);

    if (rows.length === 0) return;
    console.log(
      `📅 [REMINDER JOB] Sending ${rows.length} appointment reminders.`,
    );

    for (const visit of rows) {
      try {
        const motherPhone = decrypt(visit.phone);
        const motherName = decrypt(visit.name).split(" ")[0]; // Get first name

        const message = `Habari ${motherName}, this is a reminder from Mama na Mtoto+. You have an ANC clinic visit scheduled for tomorrow at your health facility. Please remember to attend.`;

        const success = await sendSms(motherPhone, message);

        if (success) {
          // Mark as sent so we don't send it again today
          await pool.query(
            "UPDATE anc_visits SET reminder_sent = TRUE WHERE id = $1",
            [visit.id],
          );
        }
      } catch (err) {
        console.error(
          `❌ Failed to send reminder for visit ${visit.id}:`,
          err.message,
        );
      }
    }
  } catch (err) {
    console.error("Appointment Reminder Job failed:", err);
  }
};

// Run once a day at 8:00 AM (0 8 * * *).
// For testing, change to every minute: setInterval(sendAppointmentReminders, 60 * 1000);
setInterval(sendAppointmentReminders, 24 * 60 * 60 * 1000);

module.exports = sendAppointmentReminders;
