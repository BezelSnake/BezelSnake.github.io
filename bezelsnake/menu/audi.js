const AudiArena = (() => {
    const arena = '26.223.173.248:8080', key = 'bezel-audi-gateway', limit = 100;
    const el = id => document.getElementById(id);
    const service = 'https://api.bezelsnake.io/audi/';
    const hostedSocket = 'wss://api.bezelsnake.io/audi/bezel-audi';
    const mainOrigins = ['https://bezelsnake.io', 'https://www.bezelsnake.io'];
    const onMainSite = mainOrigins.includes(location.origin);
    let sharedArenaSelected = false;
    let override = '', taps = 0, database, lastStatus = 'Ready to join', sessionDay = '', sessionCount = 0;
    try { override = localStorage.getItem(key) || ''; } catch {}
    const gateway = () => override || el('bezel-audi-gateway').content.trim();
    function matches(address) {
        try {
            const u = new URL(/^wss?:\/\//i.test(address) ? address : 'ws://' + address);
            return u.host === arena && ['/', '/slither'].includes(u.pathname) && !u.search && !u.hash && !u.username && !u.password;
        } catch { return false; }
    }
    function checkedURL(value) {
        let u;
        try { u = new URL(value); } catch {}
        const local = u?.protocol === 'ws:' && location.protocol === 'http:' &&
            ['localhost', '127.0.0.1'].includes(u.hostname) && ['localhost', '127.0.0.1'].includes(location.hostname);
        if (!u || (u.protocol !== 'wss:' && !local) || u.username || u.password || u.search || u.hash)
            throw Error('Enter the secure wss:// address of the Audi game gateway.');
        return u.href;
    }
    function isArenaLink(value) {
        let u;
        try { u = new URL(value); } catch { return false; }
        if (u.username || u.password) return false;
        if (mainOrigins.includes(u.origin) && ['/bezelsnake', '/bezelsnake/'].includes(u.pathname))
            return /^#(?:audi|(?:audi=)?[A-Za-z0-9_-]{43})$/.test(u.hash);
        return u.origin + u.pathname === service && /^#[A-Za-z0-9_-]{43}$/.test(u.hash);
    }
    if (onMainSite) {
        const arenaInput = el('input-server');
        function selectSharedArena() {
            arenaInput.value = arena;
            sharedArenaSelected = true;
        }
        function openLink() {
            if (!isArenaLink(location.href)) return;
            selectSharedArena();
            if (location.hash !== '#audi')
                history.replaceState(history.state, '', location.pathname + location.search + '#audi');
        }
        openLink();
        window.addEventListener('hashchange', openLink);
        arenaInput.addEventListener('input', () => {
            sharedArenaSelected = false;
            if (isArenaLink(arenaInput.value.trim())) {
                selectSharedArena();
                ArenaMenu.close();
            }
        });
    }
    function openDatabase() {
        if (!database) database = new Promise((resolve, reject) => {
            const open = indexedDB.open('bezel-audi-rounds', 1);
            let abandoned = false;
            const unavailable = () => { abandoned = true; reject(Error('Daily storage unavailable')); };
            const timeout = setTimeout(unavailable, 1500);
            open.onupgradeneeded = () => open.result.createObjectStore('usage');
            open.onsuccess = () => { clearTimeout(timeout); if (abandoned) open.result.close(); else resolve(open.result); };
            open.onerror = open.onblocked = () => { clearTimeout(timeout); unavailable(); };
        });
        return database;
    }
    async function usage(add = false) {
        const day = new Date().toISOString().slice(0, 10);
        let count, sessionOnly = false;
        try {
            const db = await openDatabase();
            count = await new Promise((resolve, reject) => {
                const tx = db.transaction('usage', add ? 'readwrite' : 'readonly');
                const store = tx.objectStore('usage'), read = store.get('daily');
                const timeout = setTimeout(() => {
                    try { tx.abort(); } catch { /* A completed transaction has already queued its result. */ }
                }, 1500);
                let total;
                read.onsuccess = () => {
                    total = read.result?.day === day ? read.result.total : 0;
                    if (add) store.put({day, total: ++total}, 'daily');
                };
                tx.oncomplete = () => { clearTimeout(timeout); resolve(total); };
                tx.onabort = () => { clearTimeout(timeout); reject(tx.error); };
            });
            sessionDay = day; sessionCount = count;
        } catch {
            sessionOnly = true;
            if (sessionDay !== day) { sessionDay = day; sessionCount = 0; }
            count = add ? ++sessionCount : sessionCount;
        }
        el('audi-usage').textContent = Math.min(count, limit) + ' / 100 deaths today · resets at 00:00 UTC' +
            (sessionOnly ? ' · browser storage unavailable, session count only' : '');
        return count;
    }
    const limitMessage = 'You’ve reached BezelSnake’s 100-death daily limit for Audi’s arena. Come back after 00:00 UTC or explore the full Wyrm client.';
    function status(message) {
        lastStatus = message;
        el('audi-diagnostics').textContent = message;
    }
    function routeName(route) { return route === 'host' ? 'BezelSnake host bridge' : 'Radmin VPN gateway'; }
    function route(route, connected) {
        const output = el('audi-route');
        const step = (connected ? 'Connected through ' : 'Trying ') + routeName(route) + '.';
        output.textContent = output.textContent ? output.textContent + ' ' + step : step;
    }
    if (gateway()) {
        try {
            const origin = new URL(checkedURL(gateway()));
            origin.protocol = origin.protocol === 'wss:' ? 'https:' : 'http:';
            const link = document.createElement('link');
            link.rel = 'preconnect'; link.href = origin.origin;
            document.head.append(link);
        } catch {}
    } else status('Waiting for the host’s public gateway address.');
    el('developer-unlock').onclick = () => {
        if (++taps < 5) {
            el('developer-count').textContent = (5 - taps) + ' more presses to open';
            return;
        }
        el('developer-unlock').setAttribute('aria-expanded', 'true');
        el('developer-count').textContent = '';
        el('audi-options').hidden = false;
        el('audi-gateway-url').value = gateway();
        status(lastStatus);
        usage();
    };
    el('audi-save').onclick = () => {
        const value = el('audi-gateway-url').value.trim();
        try {
            override = value ? checkedURL(value) : '';
            sharedArenaSelected = false;
            try {
                if (override) localStorage.setItem(key, override);
                else localStorage.removeItem(key);
            } catch {}
            el('audi-config-message').textContent = gateway() ? 'Gateway selected for this browser.' : 'Waiting for a gateway address from the host.';
        } catch (error) { el('audi-config-message').textContent = error.message; }
    };
    return {matches, usage, limit, limitMessage, status, route, routeName,
        url() {
            el('audi-route').textContent = '';
            if (sharedArenaSelected) return hostedSocket;
            if (!gateway()) throw Error('Audi’s arena is awaiting a public gateway address. If Audi gave you one, save it in Settings → Developer mode → Radmin VPN settings.');
            return checkedURL(gateway());
        }
    };
})();
