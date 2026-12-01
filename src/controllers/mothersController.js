const pool = require("../db/pool");
const { ApiError, errorCodes } = require("../utils/ApiError");
const { asyncHandler } = require("../utils/asyncHandler");
const { calculateRisk } = require("../utils/riskEngine");
const { encrypt, decrypt, hashForSearch } = require("../utils/encryption");
const { mergeProfile } = require("../utils/mergeProfile");
const { logAction } = require("../services/auditService");

// ── Normalize Kenyan phone ─────────────────────────────────────────────────
const normalizePhone = (phone) => {
  if (!phone) return phone;

  // 1. Remove all non-numeric characters (spaces, dashes, parentheses)
  let p = phone.toString().replace(/\D/g, "");

  // 2. Handle all Kenyan formats
  if (p.startsWith("254")) {
    // Already has country code (e.g., 254712345678)
  } else if (p.startsWith("0")) {
    // Starts with 0 (e.g., 0712345678 or 0114701038) -> convert to 254...
    p = "254" + p.substring(1);
  } else if (p.length === 9 && (p.startsWith("7") || p.startsWith("1"))) {
    // 9 digits starting with 7 or 1 (e.g., 712345678 or 114701038) -> add 254
    p = "254" + p;
  }

  // 3. Validate and return
  if (p.length === 12) {
    return "+" + p;
  }

  // Fallback for other international formats
  if (!phone.startsWith("+")) return "+" + phone;
  return phone;
};

// ── Generate 8-character registration code ─────────────────────────────────
const generateRegistrationCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 8; i++)
    out += chars[Math.floor(Math.random() * chars.length)];
  return out;
};

const safeDecrypt = (val) => {
  if (!val) return null;
  try {
    return decrypt(val);
  } catch (err) {
    return val;
  }
};

// ── Helper: Decrypt a mother row safely ────────────────────────────────────
const decryptMotherRow = (mother) => {
  if (!mother) return null;
  return {
    ...mother,
    name: safeDecrypt(mother.name),
    phone: safeDecrypt(mother.phone),
    id_number: safeDecrypt(mother.id_number),
    partner_name: safeDecrypt(mother.partner_name),
    partner_phone: safeDecrypt(mother.partner_phone),
  };
};

// ── Shared: Build full mother response + risk score ────────────────────────
const buildMotherResponse = async (rawMother) => {
  const mother = decryptMotherRow(rawMother);
  if (!mother) return null;

  const [visits, labs, vax, symptoms, alerts] = await Promise.all([
    pool.query(
      "SELECT * FROM anc_visits WHERE mother_id = $1 ORDER BY visit_number ASC",
      [mother.id],
    ),
    pool.query(
      "SELECT * FROM lab_results WHERE mother_id = $1 ORDER BY test_date DESC NULLS LAST",
      [mother.id],
    ),
    pool.query(
      "SELECT * FROM vaccinations WHERE mother_id = $1 ORDER BY administration_date ASC NULLS LAST",
      [mother.id],
    ),
    pool.query(
      "SELECT * FROM symptom_logs WHERE mother_id = $1 ORDER BY log_date DESC LIMIT 20",
      [mother.id],
    ),
    pool.query(
      "SELECT * FROM alerts WHERE mother_id = $1 ORDER BY created_at DESC LIMIT 20",
      [mother.id],
    ),
  ]);

  const ancVisits = visits.rows.map((v) => ({
    id: v.id,
    visitNumber: v.visit_number,
    scheduledWeek: v.scheduled_week,
    date: v.visit_date,
    attended: v.attended,
    bpSystolic: v.bp_systolic,
    bpDiastolic: v.bp_diastolic,
    weight: v.weight,
    fundalHeight: v.fundal_height,
    urineProtein: v.urine_protein,
    urineGlucose: v.urine_glucose,
    fetalHeartRate: v.fetal_heart_rate,
    nextAppointmentDate: v.next_appointment,
    medications: v.medications || [],
    notes: v.notes,
    recordedBy: v.recorded_by,
    recordedAt: v.recorded_at,
  }));

  const labResults = labs.rows.map((l) => ({
    id: l.id,
    name: l.name,
    value: l.value,
    unit: l.unit,
    normalRange: l.normal_range,
    status: l.status,
    recordedAt: l.recorded_at,
    recordedBy: l.recorded_by,
  }));

  const vaccinations = vax.rows.map((v) => ({
    id: v.id,
    name: v.name,
    targetWeekOrAge: v.target_week_or_age,
    dueDate: v.due_date,
    givenDate: v.given_date,
    given: v.given,
    batchNumber: v.batch_number,
    givenBy: v.given_by,
  }));

  const symptomLogs = symptoms.rows.map((s) => ({
    id: s.id,
    symptom: s.symptom,
    isDanger: s.is_danger,
    subject: s.subject,
    alertFired: s.alert_fired,
    timestamp: s.log_date || s.created_at,
  }));

  const motherResponse = {
    id: mother.id,
    name: mother.name,
    age: mother.age,
    idNumber: mother.id_number,
    phone: mother.phone,
    county: mother.county,
    subCounty: mother.sub_county,
    village: mother.village || mother.address,
    profilePhoto: mother.profile_photo_url || null,
    weeksPregnantAtRegistration: mother.weeks_pregnant_at_registration,
    registrationDate: mother.registration_date,
    edd: mother.edd,
    lmp: mother.lmp_date,
    gravida: mother.gravida,
    para: mother.para,
    bloodGroup: mother.blood_group,
    conditions: Array.isArray(mother.conditions) ? mother.conditions : [],
    nurseName: mother.nurse_name,
    nursePhone: mother.nurse_phone,
    facilityName: mother.facility_name,
    facilityCode: mother.facility_code,
    partnerName: mother.partner_name,
    partnerAge: mother.partner_age,
    partnerPhone: mother.partner_phone,
    pinSet: mother.pin_set,
    nurseEntered: mother.nurse_entered || {},
    motherEntered: mother.mother_entered || {},
    fieldConflicts: mother.field_conflicts || {},
    ancVisits,
    labResults,
    vaccinations,
    symptomLogs,
    alerts: alerts.rows,
    createdAt: mother.created_at,
    lastSyncedAt: mother.updated_at,
  };

  const risk = calculateRisk(motherResponse);

  return {
    ...motherResponse,
    riskLevel: risk.level,
    riskScore: risk.score,
    riskFactors: risk.factors,
    riskSummary: risk.summary,
    riskAlertMessage: risk.nurseAlert ? risk.alertMessage : null,
  };
};

// ── Create Mother ─────────────────────────────────────────────────────────
const createMother = asyncHandler(async (req, res) => {
  const {
    registration_code,
    nationalId,
    village,
    parity,
    lmp,
    name,
    phone,
    age,
    weeks_pregnant,
    weeksPregnantAtRegistration,
    county,
    sub_county,
    id_number,
    nurse_name,
    nurse_phone,
    facility_name,
    facility_code,
    partner_name,
    partner_age,
    partner_phone,
    profile_photo,
    conditions,
    registration_date,
    edd,
    lmp_date,
    gravida,
    para,
    blood_group,
    bloodGroup,
    address,
    emergency_contact,
  } = req.body;

  const normalizedPhone = normalizePhone(phone);
  const regCode = generateRegistrationCode();
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  // BULLETPROOF DATE SANITIZATION
  const safeDate = (val) => {
    if (!val || typeof val !== "string" || val.trim() === "") return null;
    return val.trim();
  };

  const safeRegDate = safeDate(registration_date) || new Date().toISOString();
  const safeLmp = safeDate(lmp_date) || safeDate(lmp);
  let safeEdd = safeDate(edd);

  // 1. FIND THE NURSE ID AND FACILITY
  let finalNurseId = req.nurse?.id || null;
  let finalFacilityCode = req.nurse?.facility || facility_code || "";
  let finalFacilityName = facility_name || "";
  let finalNurseName = nurse_name || "";
  let finalNursePhone = nurse_phone || "";

  if (!finalNurseId && nurse_phone) {
    const normalizedNursePhone = normalizePhone(nurse_phone);
    const nurseRes = await pool.query(
      "SELECT id, name, phone, facility_code FROM nurses WHERE phone_hash = $1",
      [hashForSearch(normalizedNursePhone)],
    );
    if (nurseRes.rows.length > 0) {
      finalNurseId = nurseRes.rows[0].id;
      finalFacilityCode = nurseRes.rows[0].facility_code;
      try {
        finalNurseName = decrypt(nurseRes.rows[0].name) || nurse_name;
        finalNursePhone = decrypt(nurseRes.rows[0].phone) || nurse_phone;
      } catch (e) {
        finalNurseName = nurseRes.rows[0].name;
        finalNursePhone = nurseRes.rows[0].phone;
      }
    }
  }

  if (finalFacilityCode) {
    const facRes = await pool.query(
      "SELECT name FROM facilities WHERE code = $1",
      [finalFacilityCode.trim().toUpperCase()],
    );
    if (facRes.rows.length > 0) {
      finalFacilityName = facRes.rows[0].name;
    }
  }

  // 2. Get Nurse Data from the Code (if verifying)
  let nurseData = {};
  if (registration_code) {
    const { rows } = await pool.query(
      "SELECT * FROM registration_codes WHERE code = $1",
      [registration_code.trim().toUpperCase()],
    );
    if (rows[0]) {
      const r = rows[0];
      if (!finalNurseId) finalNurseId = r.nurse_id;
      if (!finalFacilityCode) finalFacilityCode = r.facility_code;
      if (!finalFacilityName) finalFacilityName = r.facility_name;

      nurseData = {
        name: r.mother_name ? decrypt(r.mother_name) : "",
        id_number: r.id_number ? decrypt(r.id_number) : "",
        county: r.county,
        sub_county: r.sub_county,
        village: r.village,
        partner_name: r.partner_name ? decrypt(r.partner_name) : "",
        partner_phone: r.partner_phone ? decrypt(r.partner_phone) : "",
      };
    }
  }

  // 3. Merge (on plain text)
  const mappedIdNumber = id_number || nationalId || "";
  const motherData = {
    name,
    id_number: mappedIdNumber,
    county,
    sub_county,
    village,
    partner_name,
    partner_phone,
  };
  const { merged, conflicts, nurseEntered, motherEntered } = mergeProfile(
    nurseData,
    motherData,
  );

  // 4. Encrypt PII
  const encryptedName = encrypt(merged.name || "Unknown Mother");
  const encryptedPhone = encrypt(normalizedPhone);
  const encryptedIdNumber = encrypt(merged.id_number || nationalId || "");
  const encryptedPartnerName = merged.partner_name
    ? encrypt(merged.partner_name)
    : "";
  const encryptedPartnerPhone = merged.partner_phone
    ? encrypt(merged.partner_phone)
    : "";

  let conditionsJson = Array.isArray(conditions)
    ? JSON.stringify(conditions)
    : conditions || "[]";

  let computedWeeks =
    parseInt(weeks_pregnant || weeksPregnantAtRegistration || 0) || 0;

  if (!computedWeeks && safeLmp) {
    const lmpDate = new Date(safeLmp);
    const today = new Date();
    const diffDays = Math.floor(
      (today.getTime() - lmpDate.getTime()) / (1000 * 60 * 60 * 24),
    );
    computedWeeks = Math.max(0, Math.min(42, Math.floor(diffDays / 7)));
  }

  // Ensure EDD is calculated if missing
  if (!safeEdd && safeLmp) {
    const lmpDate = new Date(safeLmp);
    lmpDate.setDate(lmpDate.getDate() + 280);
    safeEdd = lmpDate.toISOString().split("T")[0];
  }

  const gravidaRaw = String(gravida ?? "1").replace(/\D/g, "") || "1";
  const paraRaw = String(para ?? parity ?? "0").replace(/\D/g, "") || "0";
  const gravidaStr = `G${gravidaRaw}P${paraRaw}`;
  const paraStr = `P${paraRaw}`;

  // 5. Insert / Update Mother
  const result = await pool.query(
    `INSERT INTO mothers (
        name, phone, phone_hash, name_hash, id_number_hash, county, 
        sub_county, village, id_number, partner_name, partner_phone,
        nurse_entered, mother_entered, field_conflicts,
        facility_name, facility_code, age, weeks_pregnant_at_registration,
        registration_date, edd, lmp_date, gravida, para, blood_group, address, conditions,
        nurse_name, nurse_phone, nurse_id, terms_accepted_at, 
        created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 
        $12::jsonb, $13::jsonb, $14::jsonb, $15, $16, $17::int, $18::int,
        $19::date, $20::date, $21::date, 
        $22, $23, $24, $25, $26::jsonb,
        $27, $28, $29, 
        NOW(), NOW(), NOW()
      )
            ON CONFLICT (phone_hash) DO UPDATE SET
        name           = EXCLUDED.name,
        facility_name  = EXCLUDED.facility_name,
        facility_code  = EXCLUDED.facility_code,
        nurse_name     = EXCLUDED.nurse_name,
        nurse_phone    = EXCLUDED.nurse_phone,
        nurse_id       = EXCLUDED.nurse_id,
        partner_name   = EXCLUDED.partner_name,  
        partner_phone  = EXCLUDED.partner_phone, 
        edd            = COALESCE(EXCLUDED.edd, mothers.edd),
        lmp_date       = COALESCE(EXCLUDED.lmp_date, mothers.lmp_date),
        updated_at     = NOW()
      RETURNING id, phone, name`,
    [
      encryptedName,
      encryptedPhone,
      hashForSearch(normalizedPhone),
      hashForSearch(merged.name.toLowerCase()),
      hashForSearch(merged.id_number),
      merged.county,
      merged.sub_county,
      merged.village,
      encryptedIdNumber,
      encryptedPartnerName,
      encryptedPartnerPhone,
      JSON.stringify(nurseEntered),
      JSON.stringify(motherEntered),
      JSON.stringify(conflicts),
      finalFacilityName,
      finalFacilityCode,
      age ? parseInt(age) : null,
      computedWeeks,
      safeRegDate,
      safeEdd,
      safeLmp,
      gravidaStr,
      paraStr,
      bloodGroup || blood_group || null,
      merged.village,
      conditionsJson,
      finalNurseName,
      finalNursePhone,
      finalNurseId,
    ],
  );

  const motherId = result.rows[0].id;

  if (!registration_code) {
    await pool.query(
      `INSERT INTO registration_codes 
       (code, mother_phone, mother_name, weeks_pregnant, nurse_id, facility_name, facility_code, expires_at, used)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE)`,
      [
        regCode,
        normalizedPhone,
        merged.name,
        computedWeeks,
        finalNurseId,
        finalFacilityName,
        finalFacilityCode,
        expiresAt,
      ],
    );
  } else {
    await pool.query(
      "UPDATE registration_codes SET used = TRUE WHERE code = $1",
      [registration_code.trim().toUpperCase()],
    );
  }

  res.status(201).json({
    success: true,
    data: {
      mother: {
        id: motherId,
        name: merged.name,
        phone: normalizedPhone,
        registrationCode: regCode,
      },
    },
  });
});

// ── Update Mother ──────────────────────────────────────────────────────────
const updateMother = async (req, res) => {
  const { phone } = req.params;
  const normalizedPhone = normalizePhone(phone);
  const phoneHash = hashForSearch(normalizedPhone);
  const updates = req.body;

  const allowedFields = [
    "name",
    "age",
    "id_number",
    "county",
    "sub_county",
    "village",
    "profile_photo_url",
    "profilePhoto",
    "weeks_pregnant_at_registration",
    "registration_date",
    "edd",
    "gravida",
    "para",
    "conditions",
    "bloodGroup",
    "nurse_name",
    "nurse_phone",
    "facility_name",
    "facility_code",
    "partner_name",
    "partner_age",
    "partner_phone",
    "pin_hash",
    "pin_set",
  ];

  const filteredUpdates = {};
  for (const key of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      // MAP CAMELCASE TO SNAKE_CASE
      const dbKey = key === "profilePhoto" ? "profile_photo_url" : key;

      if (
        ["name", "id_number", "partner_name", "partner_phone"].includes(key)
      ) {
        filteredUpdates[dbKey] = encrypt(String(updates[key]));
      } else if (key === "conditions") {
        filteredUpdates[dbKey] = JSON.stringify(updates[key]);
      } else {
        filteredUpdates[dbKey] = updates[key];
      }
    }
  }

  const keys = Object.keys(filteredUpdates);
  if (keys.length === 0)
    return res
      .status(400)
      .json({ success: false, error: "No valid fields to update" });

  const setClause = keys
    .map((key, i) => {
      if (
        ["age", "weeks_pregnant_at_registration", "partner_age"].includes(key)
      )
        return `"${key}" = $${i + 1}::int`;
      if (key === "pin_set") return `"${key}" = $${i + 1}::boolean`;
      if (key === "conditions") return `"${key}" = $${i + 1}::jsonb`;
      return `"${key}" = $${i + 1}`;
    })
    .join(", ");

  const values = keys.map((k) => filteredUpdates[k]);
  values.push(phoneHash);

  try {
    const query = `UPDATE mothers SET ${setClause}, updated_at = NOW() WHERE phone_hash = $${keys.length + 1} AND deleted_at IS NULL RETURNING id`;
    const result = await pool.query(query, values);
    if (result.rows.length === 0)
      return res
        .status(404)
        .json({ success: false, error: "Mother not found" });
    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ── Resolve Field Conflict ────────────────────────────────────────────────
const resolveConflict = asyncHandler(async (req, res) => {
  const { phone, field } = req.params;
  const { choose, value } = req.body;
  const allowed = [
    "county",
    "sub_county",
    "village",
    "partner_name",
    "partner_phone",
  ];

  if (!allowed.includes(field)) throw new ApiError(400, "Field not resolvable");

  const normalizedPhone = normalizePhone(phone);
  const phoneHash = hashForSearch(normalizedPhone);

  const { rows } = await pool.query(
    "SELECT field_conflicts FROM mothers WHERE phone_hash = $1",
    [phoneHash],
  );
  const c = rows[0]?.field_conflicts?.[field];
  if (!c) throw new ApiError(404, "No conflict on this field");

  const final =
    choose === "nurse" ? c.nurse : choose === "mother" ? c.mother : value;

  let finalValue = final;
  if (["partner_name", "partner_phone"].includes(field))
    finalValue = encrypt(final);

  await pool.query(
    `UPDATE mothers SET "${field}" = $1, field_conflicts = field_conflicts - $2 WHERE phone_hash = $3 AND deleted_at IS NULL`,
    [finalValue, field, phoneHash],
  );
  res.json({ success: true });
});

// ── Get Mother by Phone ───────────────────────────────────────────────────
const getMotherByPhone = asyncHandler(async (req, res) => {
  const normalizedPhone = normalizePhone(req.params.phone);

  // SECURITY: Ensure the mother is only fetching her own record
  if (req.mother && req.mother.phone !== normalizedPhone) {
    throw new ApiError(
      403,
      "Unauthorized to view this record",
      errorCodes.FORBIDDEN,
    );
  }

  const phoneHash = hashForSearch(normalizedPhone);
  const { rows } = await pool.query(
    "SELECT * FROM mothers WHERE phone_hash = $1 AND deleted_at IS NULL",
    [phoneHash],
  );
  if (rows.length === 0)
    throw new ApiError(404, `No mother found`, errorCodes.NOT_FOUND);

  const data = await buildMotherResponse(rows[0]);
  res.status(200).json({ success: true, data });
});

// ── Get Mother by ID ───────────────────────────────────────────────────────
const getMotherById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(id))
    throw new ApiError(400, "Invalid ID", errorCodes.BAD_REQUEST);

  const { rows } = await pool.query(
    "SELECT * FROM mothers WHERE id = $1 AND deleted_at is NULL",
    [id],
  );
  if (rows.length === 0)
    throw new ApiError(404, `No mother found`, errorCodes.NOT_FOUND);

  const motherFacility = (rows[0].facility_code || "").trim().toUpperCase();
  const nurseFacility = (req.facilityFilter || "").trim().toUpperCase();

  if (req.facilityFilter && motherFacility !== nurseFacility) {
    throw new ApiError(
      403,
      "Unauthorized to view this patient",
      errorCodes.FORBIDDEN,
    );
  }

  if (req.nurse.role === "nurse" && rows[0].nurse_id !== req.nurse.id) {
    throw new ApiError(
      403,
      "Unauthorized to view this patient",
      errorCodes.FORBIDDEN,
    );
  }

  const data = await buildMotherResponse(rows[0]);
  res.status(200).json({ success: true, data });
  await logAction({
    userId: req.nurse.id,
    role: req.nurse.role,
    action: "view",
    entityType: "mother",
    entityId: id,
    details: { facility: req.nurse.facility_code },
    ip: req.ip,
  });
});

// ── Get All Mothers ───────────────────────────────────────────────────────
const getAllMothers = asyncHandler(async (req, res) => {
  let query = "SELECT * FROM mothers WHERE deleted_at IS NULL";
  const params = [];

  // 1. Facility Filter
  if (req.facilityFilter) {
    query += " AND UPPER(TRIM(facility_code)) = UPPER(TRIM($1))";
    params.push(req.facilityFilter);
  }

  // 2. Nurse Filter (Only show their own patients)
  if (req.nurse.role === "nurse") {
    query += ` AND nurse_id = $${params.length + 1}`;
    params.push(req.nurse.id);
  }

  query += " ORDER BY created_at DESC";
  const result = await pool.query(query, params);

  const mothers = result.rows.map((m) => {
    const decrypted = decryptMotherRow(m);
    return {
      id: decrypted.id,
      name: decrypted.name,
      phone: decrypted.phone,
      age: decrypted.age,
      idNumber: decrypted.id_number,
      county: decrypted.county,
      weeksPregnantAtRegistration: decrypted.weeks_pregnant_at_registration,
      edd: decrypted.edd,
      nurseName: decrypted.nurse_name,
      nursePhone: decrypted.nurse_phone,
      facilityName: decrypted.facility_name,
      facilityCode: decrypted.facility_code,
      createdAt: decrypted.created_at,
    };
  });

  res.status(200).json({ success: true, data: mothers });
});

// ── Search Mothers ─────────────────────────────────────────────────────────
const searchMothers = asyncHandler(async (req, res) => {
  const q = (req.query.q || "").trim();
  let query = "SELECT * FROM mothers WHERE deleted_at IS NULL";
  const params = [];
  const conditions = [];

  if (req.facilityFilter) {
    conditions.push(
      `UPPER(TRIM(facility_code)) = UPPER(TRIM($${params.length + 1}))`,
    );
    params.push(req.facilityFilter);
  }

  // 2. Nurse Filter
  if (req.nurse.role === "nurse") {
    conditions.push(`nurse_id = $${params.length + 1}`);
    params.push(req.nurse.id);
  }

  if (q) {
    const digitsOnly = q.replace(/\D/g, "");
    let normalized = q;
    if (digitsOnly.length >= 9) {
      if (digitsOnly.startsWith("0"))
        normalized = "+254" + digitsOnly.substring(1);
      else if (digitsOnly.startsWith("254")) normalized = "+" + digitsOnly;
      else if (/^[17]\d{8}$/.test(digitsOnly)) normalized = "+254" + digitsOnly;
    }

    const phoneHash = hashForSearch(normalized);
    const idHash = hashForSearch(q);
    const nameHash = hashForSearch(q.toLowerCase());

    conditions.push(
      `(phone_hash = $${params.length + 1} OR id_number_hash = $${params.length + 2} OR name_hash = $${params.length + 3})`,
    );
    params.push(phoneHash, idHash, nameHash);
  }

  if (conditions.length > 0) query += " AND " + conditions.join(" AND ");
  query += " ORDER BY created_at DESC LIMIT 50";

  const result = await pool.query(query, params);

  const mothers = result.rows.map((m) => {
    const decrypted = decryptMotherRow(m);
    return {
      id: decrypted.id,
      name: decrypted.name,
      phone: decrypted.phone,
      age: decrypted.age,
      idNumber: decrypted.id_number,
      county: decrypted.county,
      weeksPregnantAtRegistration: decrypted.weeks_pregnant_at_registration,
      edd: decrypted.edd,
      nurseName: decrypted.nurse_name,
      nursePhone: decrypted.nurse_phone,
      facilityName: decrypted.facility_name,
    };
  });

  res.status(200).json({ success: true, data: mothers });
});

// ── Upload Profile Photo ───────────────────────────────────────────────────
const uploadProfilePhoto = async (req, res) => {
  try {
    const supabase = require("../db/supabase");
    const { phone, base64Image } = req.body;
    const normalizedPhone = normalizePhone(phone);
    const phoneHash = hashForSearch(normalizedPhone);

    const buffer = Buffer.from(
      base64Image.replace(/^data:image\/\w+;base64,/, ""),
      "base64",
    );
    const filename = `avatars/${normalizedPhone}.jpg`;

    const { error } = await supabase.storage
      .from("profiles")
      .upload(filename, buffer, { contentType: "image/jpeg", upsert: true });
    if (error)
      return res.status(500).json({ success: false, error: error.message });

    const { data: urlData } = supabase.storage
      .from("profiles")
      .getPublicUrl(filename);
    await pool.query(
      "UPDATE mothers SET profile_photo_url = $1 WHERE phone_hash = $2 AND deleted_at IS NULL",
      [urlData.publicUrl, phoneHash],
    );

    res.json({ success: true, profilePhotoUrl: urlData.publicUrl });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
const updatePhoto = asyncHandler(async (req, res) => {
  const { phone } = req.params;
  const normalizedPhone = normalizePhone(phone);
  if (req.mother && req.mother.phone !== normalizedPhone) {
    throw new ApiError(
      403,
      "Unauthorized to modify this profile",
      errorCodes.FORBIDDEN,
    );
  }
  const phoneHash = hashForSearch(normalizedPhone);
  const { photo } = req.body;

  if (photo && photo.length > 150000) {
    throw new ApiError(413, "Image too large", errorCodes.BAD_REQUEST);
  }

  await pool.query(
    "UPDATE mothers SET photo_data = $1, updated_at = NOW() WHERE phone_hash = $2 AND deleted_at IS NULL",
    [photo ? encrypt(photo) : null, phoneHash],
  );

  res.json({ success: true });
});

const removePartner = asyncHandler(async (req, res) => {
  const { phone } = req.params;
  const normalizedPhone = normalizePhone(phone);
  if (req.mother && req.mother.phone !== normalizedPhone) {
    throw new ApiError(
      403,
      "Unauthorized to modify this profile",
      errorCodes.FORBIDDEN,
    );
  }
  const phoneHash = hashForSearch(normalizedPhone);

  await pool.query(
    "UPDATE mothers SET partner_name = NULL, partner_phone = NULL, updated_at = NOW() WHERE phone_hash = $1 AND deleted_at IS NULL",
    [phoneHash],
  );

  res.json({ success: true, message: "Partner removed" });
});

const deleteMother = asyncHandler(async (req, res) => {
  if (!req.mother || !req.mother.phone) {
    throw new ApiError(401, "Authentication required");
  }

  const phoneHash = hashForSearch(normalizePhone(req.mother.phone));

  const result = await pool.query(
    `UPDATE mothers 
     SET 
       deletion_requested_at = NOW(),
       updated_at = NOW()
     WHERE phone_hash = $1 AND deleted_at IS NULL 
     RETURNING id`,
    [phoneHash],
  );

  if (result.rows.length === 0) {
    throw new ApiError(404, "Mother not found or already deleted");
  }

  res.json({
    success: true,
    message:
      "Account deletion requested. You have 7 days to contact support if this was a mistake. After 7 days, your data will be anonymized.",
  });
});

const savePushToken = asyncHandler(async (req, res) => {
  const { phone } = req.params;
  const { token } = req.body;
  const normalizedPhone = normalizePhone(phone);

  if (req.mother && req.mother.phone !== normalizedPhone) {
    throw new ApiError(
      403,
      "Unauthorized to modify this profile",
      errorCodes.FORBIDDEN,
    );
  }

  // Ensure a token was actually provided
  if (!token) {
    throw new ApiError(
      400,
      "Push token is required",
      errorCodes.VALIDATION_ERROR,
    );
  }

  const phoneHash = hashForSearch(normalizedPhone);

  const result = await pool.query(
    "UPDATE mothers SET push_token = $1, updated_at = NOW() WHERE phone_hash = $2 AND deleted_at IS NULL RETURNING id",
    [token, phoneHash],
  );

  if (result.rows.length === 0) {
    throw new ApiError(404, "Mother profile not found", errorCodes.NOT_FOUND);
  }

  res.json({
    success: true,
    message: "Push token saved successfully",
  });
});
module.exports = {
  createMother,
  updateMother,
  getMotherByPhone,
  getMotherById,
  getAllMothers,
  searchMothers,
  uploadProfilePhoto,
  resolveConflict,
  updatePhoto,
  removePartner,
  savePushToken,
  deleteMother,
};
