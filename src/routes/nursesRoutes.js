const express = require("express");
const router = express.Router();
const { authenticate, requireRole } = require("../middleware/chvAuth");
const {
  nurseLogin,
  createNurse,
  inviteNurse,
  registerFromInvitation,
  getNursesByFacility,
  changePin, // 👈 ADD THIS LINE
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
    await pool.query("UPDATE nurses SET push_subscription = $1 WHERE id = $2", [
      req.body.subscription,
      req.nurse.id,
    ]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false });
  }
});
module.exports = router;
