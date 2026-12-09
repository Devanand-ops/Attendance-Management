import { createServer } from "node:http";
import { handleApiRequest } from "./api-app.js";

const port = Number(process.env.API_PORT || 3001);
createServer(handleApiRequest).listen(port, () => console.log(`Attendance API listening on http://localhost:${port}`));
