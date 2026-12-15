import { createServer } from "node:http";
import { handleApiRequest } from "./api-app.js";

const port = Number(process.env.PORT || process.env.API_PORT || 3001);
createServer(handleApiRequest).listen(port, "0.0.0.0", () => console.log(`Attendance API listening on port ${port}`));
