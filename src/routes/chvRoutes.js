const express = require("express");
const router = express.Router();
const {
  authenticate,
  facilityIsolation,
  requireRole,
} = require("../middleware/chvAuth");
const { getStats } = require("../controllers/statsController");
const { nurseLogin } = require("../controllers/nursesController");
const { getMohAnalytics } = require("../controllers/analyticsController");

// ── Login (Public) ─────────────────────────────────────────────────────────
router.post("/login", nurseLogin);

// ── Stats (Protected + Facility Isolated) ──────────────────────────────────
router.get("/stats", authenticate, facilityIsolation, getStats);
router.get(
  "/analytics",
  authenticate,
  requireRole(["super_admin"]),
  getMohAnalytics,
);

module.exports = router;
