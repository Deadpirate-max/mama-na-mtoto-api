const webpush = require("web-push");
const pool = require("../db/pool");

// Configure web-push with our VAPID keys
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || "mailto:admin@mamanamtoto.com",
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY,
);

const sendPushToFacilityAdmin = async (facilityCode, title, body, url) => {
  try {
    // Find the facility admin for this facility
    const { rows } = await pool.query(
      `SELECT push_subscription FROM nurses 
       WHERE facility_code = $1 AND role = 'facility_admin' AND push_subscription IS NOT NULL`,
      [facilityCode],
    );

    if (rows.length === 0) return;

    const payload = JSON.stringify({ title, body, url });

    for (const row of rows) {
      try {
        await webpush.sendNotification(row.push_subscription, payload);
        console.log(`✅ Push notification sent to admin at ${facilityCode}`);
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          // Subscription is expired/invalid, remove it from DB
          await pool.query(
            `UPDATE nurses SET push_subscription = NULL WHERE push_subscription->>'endpoint' = $1`,
            [row.push_subscription.endpoint],
          );
        }
      }
    }
  } catch (error) {
    console.error("Push notification error:", error.message);
  }
};

module.exports = { sendPushToFacilityAdmin };
