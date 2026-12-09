import mysql from "mysql2/promise";

let pool;

export function getPool() {
  if (!pool) {
    const required = ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"];
    const missing = required.filter((key) => !process.env[key]);
    if (missing.length) throw new Error(`Missing MySQL settings in .env: ${missing.join(", ")}`);

    pool = mysql.createPool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl: process.env.DB_SSL === "true" ? {} : undefined,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      timezone: "Z",
      dateStrings: true,
      // Keep the database host local for this development-only authentication option.
      allowPublicKeyRetrieval: true,
    });
  }

  return pool;
}
