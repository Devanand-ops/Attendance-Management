import { createServer } from "node:http";
import { handleApiRequest } from "./api-app.js";
import { startAutoTrainScheduler } from "./admin-rag.js";
import { getPool } from "./db.js";

const port = Number(process.env.PORT || process.env.API_PORT || 3001);
const server = createServer(handleApiRequest);
const stopScheduler = startAutoTrainScheduler(getPool());

server.listen(port, "0.0.0.0", () => console.log(`Attendance API listening on port ${port}`));

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    stopScheduler();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
