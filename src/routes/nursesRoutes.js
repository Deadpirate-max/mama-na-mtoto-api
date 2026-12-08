const express = require("express");
const router = express.Router();
const pool = require("../db/pool");
const { authenticate, requireRole } = require("../middleware/chvAuth");
const {
  nurseLogin,
  createNurse,
  inviteNurse,
  registerFromInvitation,
  getNursesByFacility,
  changePin,
} = require("../controllers/nursesController");

// Public
router.post("/login", nurseLogin);
router.post("/register/:token", registerFromInvitation);

// Protected (Any logged-in nurse/admin)
router.post("/change-pin", authenticate, changePin);

// Super Admin & Facility Admin
router.post(
  "/create",
  authenticate,
  requireRole(["super_admin", "facility_admin"]),
  createNurse,
);
router.post(
  "/invite",
  authenticate,
  requireRole(["super_admin", "facility_admin"]),
  inviteNurse,
);
router.get(
  "/facility/:facilityCode",
  authenticate,
  requireRole(["super_admin", "facility_admin"]),
  getNursesByFacility,
);
router.put("/push-subscription", authenticate, async (req, res) => {
  try {
    const { subscription } = req.body;
    const nurseId = req.nurse?.id;

    if (!subscription || !nurseId) {
      return res
        .status(400)
        .json({ success: false, error: "Missing subscription or user ID" });
    }

    await pool.query(
      "UPDATE nurses SET push_subscription = $1::jsonb WHERE id = $2::int",
      [JSON.stringify(subscription), nurseId],
    );

    res.json({ success: true });
  } catch (err) {
    console.error("Failed to save push subscription:", err);
    res.status(500).json({ success: false, error: "Database error" });
  }
});
module.exports = router;
