'use strict';
const fs = require('node:fs');

// The directory is populated by the VM's arena refresh service. Only an exact
// listed authority can enable a nonstandard port. DNS/public-IP checks still run.
module.exports = function arenaRoutes(file = '/var/lib/bezel-public-arenas/arenas.json') {
    let nextRead = 0, entries = new Map();
    return {lookup(address) {
        if (Date.now() >= nextRead) {
            nextRead = Date.now() + 60000;
            const fresh = new Map();
            try {
                const {rows} = JSON.parse(fs.readFileSync(file, 'utf8'));
                for (const row of rows) {
                    if (row.v4) fresh.set(row.v4, row);
                    if (row.v6) fresh.set(row.v6, row);
                }
            } catch { fresh.clear(); }
            entries = fresh;
        }
        return entries.get(address) ?? null;
    }};
};
