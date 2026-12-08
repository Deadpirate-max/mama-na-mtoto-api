const webpush = require("web-push");
const pool = require("../db/pool");

const publicKey = process.env.VAPID_PUBLIC_KEY;
const privateKey = process.env.VAPID_PRIVATE_KEY;

let webpushInitialized = false;

if (publicKey && privateKey) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:admin@mamanamtoto.com",
    publicKey,
    privateKey,
  );
  webpushInitialized = true;
  console.log("✅ Web Push Notifications Initialized");
} else {
  console.warn(
    "⚠️ VAPID keys missing in environment. Web Push notifications are disabled.",
  );
}

const sendPushToFacilityAdmin = async (facilityCode, title, body, url) => {
  // 🚨 SAFETY CHECK: If keys aren't set, silently skip without crashing
  if (!webpushInitialized) return;

  try {
    // ... (the rest of your function remains exactly the same)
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
