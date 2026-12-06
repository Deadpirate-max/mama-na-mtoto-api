const AfricasTalking = require("africastalking");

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

/**
 * Sends an SMS via Africa's Talking.
 * @param {string} to - Recipient phone number (e.g., +254712345678)
 * @param {string} message - The text message
 */
const sendSms = async (to, message) => {
  if (!sms) {
    console.error("❌ Cannot send SMS: AT not initialized.");
    return false;
  }

  try {
    const options = {
      to: [to],
      message: message,
    };

    // Only add the 'from' (Sender ID) if we are in production and have it set
    if (process.env.AT_SENDER_ID && process.env.AT_USERNAME !== "sandbox") {
      options.from = process.env.AT_SENDER_ID;
    }

    const response = await sms.send(options);

    // Mask the phone number in logs for privacy
    const maskedPhone = to.slice(0, 7) + "****" + to.slice(-2);
    console.log(`✅ SMS sent to ${maskedPhone}`);
    return true;
  } catch (error) {
    console.error("❌ SMS send failed:", error.message);
    return false;
  }
};

module.exports = { sendSms };
