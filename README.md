# Daymark Attendance

Daymark is an attendance app with a React/Vite frontend, a Node.js API, and MySQL storage.

## Project folders

- `frontend/` contains the React and Vite web app.
- `backend/` contains the Node.js API, Vercel API route, and MySQL schema.
- Root scripts start both parts for local development.

## Start the app

1. Install Node.js and MySQL.
2. Follow [DATABASE_SETUP.md](DATABASE_SETUP.md) to create the database and tables.
3. Copy `.env.example` to `.env` in the project root and fill in the MySQL connection values. Do not share or commit `.env`.
4. From the repository root, run `npm install` and then `npm run dev`.
5. Open the local Vite address printed in the terminal. The first sign-in creates the admin account.

The admin creates employee accounts. A secure temporary password is shown to the admin once after employee creation; the employee signs in with their email and temporary password, then chooses a new password. Employees can punch their own attendance. Admins manage employee records and schedules.

## Build

Run `npm run build` to create a production frontend build in `frontend/dist/`.

## Deploy the frontend to Netlify and the API to Vercel

The frontend uses same-origin `/api/...` requests. Netlify proxies those requests to the Vercel API so the browser can keep using the secure session cookie.

1. Create a managed MySQL database that accepts remote connections. Run `backend/schema.sql` against it, including the `auth_sessions` table. The local MySQL user in the setup example is only for local development; create a database user permitted to connect from your Vercel deployment.
2. Import this GitHub repository into Vercel. In **Settings -> Build and Deployment**, set **Root Directory** to `backend` and **Framework Preset** to Other. Use `npm install` as the install command and `npm run build` as the build command; leave the output directory empty. The API function is in `backend/api/[...path].js`, and `backend/package-lock.json` locks its dependencies.
3. In Vercel project settings, add `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` using the managed database values. Set `DB_SSL=true` if your database provider requires TLS. Apply them to Production and redeploy.
4. Open `https://YOUR-VERCEL-PROJECT.vercel.app/api/health`. It should return JSON containing `"ok":true`.
5. In the Netlify site settings, add `VERCEL_API_HOST` as a build environment variable. Set it to the Vercel API hostname only, such as `daymark-api.vercel.app` (no `https://` or path). For a custom Vercel domain, use that hostname instead. Keep it available to the Production and Deploy Previews contexts if you use previews.
6. Import the same GitHub repository into Netlify from the repository root. `netlify.toml` builds the `frontend` workspace, publishes `frontend/dist`, and proxies `/api/*` to the configured Vercel host. Deploy the site. Future pushes to the connected GitHub branch will trigger new deployments on both providers.
7. Open `https://YOUR-NETLIFY-SITE.netlify.app/api/health`. It should return the same JSON. Then open the site and create the first admin account.

Keep database credentials in Vercel environment variables only. Never commit `.env` or put database credentials in Netlify's frontend variables.
