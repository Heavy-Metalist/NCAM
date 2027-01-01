// SQLite-backed subset of D1 for deterministic, offline tests on Node 24.
import {timingSafeEqual} from "node:crypto";
// Node exposes the Workers constant-time primitive in node:crypto.
crypto.subtle.timingSafeEqual ??= timingSafeEqual;
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";

export function database(filename=":memory:") {
    const sql = new DatabaseSync(filename);
    sql.exec("PRAGMA foreign_keys = ON");
    // Local file-backed preview only: prevent costly fsync on every tile receipt
    // and auth/rate-limit update on slow Windows temp volumes. Production D1 is unchanged.
    if(filename!==":memory:") sql.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
    if (!sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ncpa_terrain_state'").get()) {
    sql.exec(readFileSync(new URL("../migrations/0001_identity.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0002_properties.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0003_private_reclamation.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0004_residents.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0005_property_archive.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0006_residence_sequence.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0007_herald.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0008_herald_collectors.sql",import.meta.url),"utf8"));
    sql.exec(readFileSync(new URL("../migrations/0009_terrain.sql",import.meta.url),"utf8"));
    }
    // Only the synthetic adapter opens a newly migrated database.
    if (!sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='maintenance'").get()) {
        sql.exec(readFileSync(new URL("../migrations/0010_maintenance.sql",import.meta.url),"utf8"));
        sql.prepare("UPDATE maintenance SET phase='normal',job='',release=?").run(crypto.randomUUID());
    }
    if (!sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='owner_window'").get())
        sql.exec(readFileSync(new URL("../migrations/0011_owner_window.sql",import.meta.url),"utf8"));
    if (!sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='ncpa_review'").get())
        sql.exec(readFileSync(new URL("../migrations/0012_ownership_review.sql",import.meta.url),"utf8"));
    if (!sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='resident_membership'").get())
        sql.exec(readFileSync(new URL("../migrations/0013_multiple_claims.sql",import.meta.url),"utf8"));
    if (!sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='ncpa_required_name'").get())
        sql.exec("BEGIN;\n"+readFileSync(new URL("../migrations/0014_public_names.sql",import.meta.url),"utf8")+"\nCOMMIT;");
    return {
        sql,
        prepare(query) {
            const stmt = sql.prepare(query);
            return {
                args: [],
                bind(...values) { this.args = values; return this; },
                first() { return stmt.all(...this.args)[0] ?? null; },
                run() {
                    const results = stmt.all(...this.args);
                    return {results,meta:sql.prepare("SELECT changes() AS changes").get()};
                },
                all() { return this.run(); }
            };
        },
        batch(statements) {
            sql.exec("BEGIN");
            try {
                const results = statements.map(s => s.run());
                sql.exec("COMMIT");
                return results;
            } catch (error) {
                sql.exec("ROLLBACK");
                throw error;
            }
        }
    };
}

// Synthetic accepted roster. Production can only publish through reconciliation.
export function seedRoster(sql,names) {
    sql.prepare("UPDATE herald SET roster=?,collected=1 WHERE id=1 AND collected IS NULL")
        .run(JSON.stringify(names.map(n=>n.toLowerCase())));
    for (const n of names) sql.prepare("INSERT OR REPLACE INTO herald_spelling VALUES(lower(?),?)").run(n,n);
}
