import { syncJobs } from "./services/jobSyncService.js";
import { pool } from "./database/connection.js";

async function main() {
    try {
        await syncJobs();
    } finally {
        await pool.end();
    }
}

main().catch(console.error);
