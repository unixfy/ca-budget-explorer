-- Data pipeline metadata (scripts/etl/run.ts writes; the Worker reads `datasets`).
CREATE TABLE datasets (fiscal_year TEXT NOT NULL, point_in_time TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('live','staged')), version_hash TEXT NOT NULL, publication TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (fiscal_year, point_in_time, status));
-- outcome: uploading | published | staged | noop | failed | heartbeat | promoted | pruned
CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, finished_at TEXT, trigger TEXT, git_sha TEXT, log_url TEXT, fiscal_year TEXT, point_in_time TEXT, outcome TEXT NOT NULL, inputs_hash TEXT, output_hash TEXT, checks_pass INTEGER, checks_total INTEGER);
CREATE TABLE raw_files (inputs_hash TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY (inputs_hash, path));
