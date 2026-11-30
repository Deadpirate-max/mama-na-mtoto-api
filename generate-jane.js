const pool = require("./src/db/pool"); // Adjust path if your db pool is elsewhere
const { encrypt, hashForSearch } = require("./src/utils/encryption");
const bcrypt = require("bcryptjs");

const createTestNurse = async () => {
  try {
    const testPhone = "+254722222222"; // A dummy phone number for testing
    const facilityCode = "KNH-001"; // Based on your screenshot
    const rawPin = "1234";

    console.log("Hashing PIN...");
    const salt = await bcrypt.genSalt(10);
    const pinHash = await bcrypt.hash(rawPin, salt);

    console.log("Encrypting PII...");
    const encryptedName = encrypt("Test Nurse (Escalation)");
    const encryptedPhone = encrypt(testPhone);
    const phoneHash = hashForSearch(testPhone);

    console.log("Inserting into DB...");
    // We use ON CONFLICT to update if the dummy phone already exists, making it safe to run multiple times
    const query = `
      INSERT INTO nurses (name, phone, phone_hash, facility_code, role, pin_hash, status)
      VALUES ($1, $2, $3, $4, $5, $6, 'active')
      ON CONFLICT (phone_hash) 
      DO UPDATE SET 
        status = 'active', 
        facility_code = EXCLUDED.facility_code,
        pin_hash = EXCLUDED.pin_hash
      RETURNING id, facility_code;
    `;

    const res = await pool.query(query, [
      encryptedName,
      encryptedPhone,
      phoneHash,
      facilityCode,
      "nurse",
      pinHash,
    ]);

    console.log("✅ Test Nurse Created/Updated successfully!");
    console.log("Nurse ID:", res.rows[0].id);
    console.log("Facility:", res.rows[0].facility_code);
    console.log(`Login Phone: ${testPhone}`);
    console.log(`Login PIN: ${rawPin}`);
  } catch (err) {
    console.error("❌ Error creating test nurse:", err);
  } finally {
    pool.end(); // Close the connection so the script exits
  }
};

createTestNurse();
