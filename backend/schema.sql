CREATE TABLE IF NOT EXISTS employees (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  department VARCHAR(120) NOT NULL,
  card_id VARCHAR(80) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS admin_users (
  id TINYINT UNSIGNED PRIMARY KEY,
  username VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT one_admin_account CHECK (id = 1)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS attendance (
  id CHAR(36) PRIMARY KEY,
  employee_id CHAR(36) NOT NULL,
  work_date DATE NOT NULL,
  entry_at DATETIME(3) NOT NULL,
  exit_at DATETIME(3) NULL,
  UNIQUE KEY one_record_per_employee_per_day (employee_id, work_date),
  CONSTRAINT attendance_employee_fk
    FOREIGN KEY (employee_id) REFERENCES employees(id)
    ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS work_schedule (
  id TINYINT UNSIGNED PRIMARY KEY,
  check_in_time TIME NOT NULL,
  check_out_time TIME NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  role VARCHAR(16) NOT NULL,
  username VARCHAR(255) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  employee_id CHAR(36) NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY auth_sessions_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rag_chunks (
  id VARCHAR(128) PRIMARY KEY,
  kind VARCHAR(32) NOT NULL,
  title VARCHAR(255) NOT NULL,
  content TEXT NOT NULL,
  embedding LONGTEXT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rag_metadata (
  id TINYINT UNSIGNED PRIMARY KEY,
  trained_at DATETIME NOT NULL,
  chunk_count INT UNSIGNED NOT NULL DEFAULT 0,
  employee_count INT UNSIGNED NOT NULL DEFAULT 0,
  attendance_count INT UNSIGNED NOT NULL DEFAULT 0,
  embedding_model VARCHAR(128) NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rag_schedule (
  id TINYINT UNSIGNED PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  train_time TIME NOT NULL DEFAULT '09:00:00',
  tz_offset_minutes SMALLINT NOT NULL DEFAULT 0,
  time_zone VARCHAR(64) NULL,
  last_auto_trained_date DATE NULL,
  last_auto_trained_at DATETIME NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

INSERT IGNORE INTO work_schedule (id, check_in_time, check_out_time)
VALUES (1, '09:00:00', '17:00:00');
