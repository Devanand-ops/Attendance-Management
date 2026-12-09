# MySQL setup

Run SQL statements in MySQL Workbench using an account with permission to create databases and users.

## Create the database and app user

Choose a strong database password and replace the example value before running this SQL:

```sql
CREATE DATABASE daymark_attendance
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER 'daymark_app'@'localhost'
  IDENTIFIED BY 'ReplaceWithYourOwnStrongPassword';

GRANT SELECT, INSERT, UPDATE, DELETE
  ON daymark_attendance.*
  TO 'daymark_app'@'localhost';
```

If the database or user already exists, skip its `CREATE` statement. Use the existing database and make sure the app user has the listed permissions.

## Create the tables

In Workbench, select `daymark_attendance` as the default schema, open `backend/schema.sql`, and run it. It creates employee accounts, admin account, attendance records, work schedule, persistent login sessions, and the default 09:00-17:00 schedule.

If you already have the older `employees` table, run this one-time migration before starting the app:

```sql
ALTER TABLE employees
ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
```

## Configure the project

Copy `.env.example` to `.env` in the project root and set the same database username and password used above. Example:

```dotenv
DB_HOST=localhost
DB_PORT=3306
DB_NAME=daymark_attendance
DB_USER=daymark_app
DB_PASSWORD=your-actual-database-password
```

Save `.env`; it is excluded from version control and should remain private. Then run `npm install` followed by `npm run dev` from the repository root. The Node API checks the database connection when it starts. The app user has CRUD permissions only; run future schema changes in Workbench using an authorized database account.
