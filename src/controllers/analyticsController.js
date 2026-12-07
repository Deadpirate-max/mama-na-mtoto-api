const pool = require("../db/pool");
const { asyncHandler } = require("../utils/asyncHandler");
const { calculateRisk } = require("../utils/riskEngine"); // 👈 Import the engine

exports.getMohAnalytics = asyncHandler(async (req, res) => {
  try {
    // 1. High-Level Counts
    const counts = await pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM mothers WHERE deleted_at IS NULL) as total_mothers,
        (SELECT COUNT(*) FROM facilities) as total_facilities,
        (SELECT COUNT(*) FROM nurses WHERE status = 'active') as active_nurses,
        (SELECT COUNT(*) FROM alerts WHERE status = 'open') as open_alerts,
        (SELECT COUNT(*) FROM alerts WHERE severity = 'critical' AND status = 'open') as critical_alerts
    `);

    // 2. Mothers by County
    const counties = await pool.query(`
      SELECT 
        COALESCE(county, 'Unknown') as name, 
        COUNT(*)::int as value 
      FROM mothers 
      WHERE deleted_at IS NULL 
      GROUP BY county 
      ORDER BY value DESC
    `);

    // 3. ACCURATE Risk Distribution using riskEngine.js
    // Fetch all necessary data to feed into the engine
    const mothersData = await pool.query(`
      SELECT 
        m.id, m.age, m.conditions, m.edd,
        (SELECT json_agg(v.*) FROM anc_visits v WHERE v.mother_id = m.id) as anc_visits,
        (SELECT json_agg(l.*) FROM lab_results l WHERE l.mother_id = m.id) as lab_results,
        (SELECT json_agg(s.*) FROM symptom_logs s WHERE s.mother_id = m.id AND s.log_date >= NOW() - INTERVAL '7 days') as symptom_logs
      FROM mothers m
      WHERE m.deleted_at IS NULL
    `);

    const riskCounts = { low: 0, medium: 0, high: 0, critical: 0 };

    mothersData.rows.forEach((mother) => {
      // Format the DB data to match what the engine expects
      const profile = {
        age: mother.age,
        conditions: mother.conditions || [],
        edd: mother.edd,
        ancVisits: mother.anc_visits || [],
        labResults: mother.lab_results || [],
        symptomLogs: mother.symptom_logs || [],
      };

      // Run the engine
      const risk = calculateRisk(profile);

      // Increment the counter
      if (riskCounts[risk.level] !== undefined) {
        riskCounts[risk.level] += 1;
      }
    });

    const riskDist = [
      { name: "Low Risk", value: riskCounts.low },
      { name: "Medium Risk", value: riskCounts.medium },
      { name: "High Risk", value: riskCounts.high },
      { name: "Critical Risk", value: riskCounts.critical },
    ];

    // 4. Facility Performance (Visits recorded this month)
    const visits = await pool.query(`
      SELECT 
        UPPER(TRIM(facility_code)) as facility,
        COUNT(*)::int as total_visits
      FROM anc_visits v
      JOIN mothers m ON v.mother_id = m.id
      WHERE v.created_at >= date_trunc('month', CURRENT_DATE)
      GROUP BY facility_code
      ORDER BY total_visits DESC
      LIMIT 10
    `);

    res.json({
      success: true,
      data: {
        stats: counts.rows[0],
        counties: counties.rows,
        riskDistribution: riskDist,
        topFacilities: visits.rows,
      },
    });
  } catch (err) {
    console.error("Analytics Error:", err);
    res.status(500).json({ success: false, error: "Failed to load analytics" });
  }
});
