const fs = require("fs");
const path = require("path");
const pool = require("../src/db/pool");

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");

async function ensureMigrationTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
}

async function runMigrations() {
  await ensureMigrationTable();

  // Get already applied migrations
  const { rows } = await pool.query("SELECT version FROM schema_migrations");
  const applied = new Set(rows.map((r) => r.version));

  // Get all .sql files, sorted
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql") && !f.startsWith("000_"))
    .sort();

  let count = 0;

  for (const file of files) {
    if (applied.has(file)) {
      console.log(`⏭️  Skipping (already applied): ${file}`);
      continue;
    }

    console.log(`🚀 Applying: ${file}`);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf-8");

    try {
      await pool.query(sql);
      await pool.query("INSERT INTO schema_migrations (version) VALUES ($1)", [
        file,
      ]);
      console.log(`✅ Applied: ${file}`);
      count++;
    } catch (err) {
      console.error(`❌ Failed to apply ${file}:`, err.message);
      process.exit(1);
    }
  }

  console.log(`\n✅ Done. ${count} migration(s) applied.`);
  await pool.end();
}

runMigrations().catch((err) => {
  console.error("Migration runner crashed:", err);
  process.exit(1);
});
