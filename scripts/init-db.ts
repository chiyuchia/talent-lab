import { closeDb, getDb } from "../src/server/db";
getDb();
closeDb();
console.log("SQLite schema is ready.");
