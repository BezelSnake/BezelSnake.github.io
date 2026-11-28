(() => {
  'use strict';

  const element = (id) => document.getElementById(id);
  const sheet = 'http://www.w3.org/2000/svg';
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const numbers = new Intl.NumberFormat('en');
  const eventIcons = {
    founding: ['crown', '#e8c691'], expansion: ['flag', '#9dbfa3'], alliance: ['alliance', '#8ebfb5'],
    war: ['war', '#dea18c'], peace: ['peace', '#abca99'], conquest: ['flag', '#d6a586'],
    collapse: ['flag', '#b8a8b6'], economy: ['coins', '#d0b579'], rebellion: ['spark', '#dda885'], capital: ['spark', '#e8c691'],
  };
  const changes = { peace: 'Make peace', war: 'Declare war', alliance: 'Form an alliance' };
  let world = null;
  let map = null;
  let selected = null;
  let working = false;
  let connected = false;
  let landCells = 0;
  let detailId = null;
  let relationSource = null;
  let socket, key, pending, reconnectTimer, handshakeTimer;
  let retryMs = 1000, sequence = 0, leaving = false;
  let placementOwner = null;
  let breakaway = null;
  let capitalNotice = '';
  let noticeTimer = 0;
  const rows = new Map();
  const eventKeys = new WeakMap();

  function make(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name, cls = 'icon') {
    const svg = document.createElementNS(sheet, 'svg');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(sheet, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }

  function showMessage(id, message) {
    const box = element(id);
    box.hidden = !message;
    if (box.textContent !== message) box.textContent = message;
  }

  function displayStatus(state, text) {
    const status = element('status');
    status.dataset.state = state;
    const message = status.querySelector('span');
    if (message.textContent !== text) message.textContent = text;
  }

  function dateText(month, short = false) {
    const year = numbers.format(Math.floor(month / 12) + 1);
    return monthNames[month % 12] + (short ? ' · Y' : ' · Year ') + year;
  }

  function percentage(land) {
    return landCells ? land / landCells * 100 : 0;
  }

  function flag(nation) {
    const badge = make('span', 'flag');
    badge.setAttribute('aria-hidden', 'true');
    badge.style.setProperty('--flag', nation.color);
    badge.dataset.pattern = (nation.id - 1) % 6;
    return badge;
  }

  function nationById(id) {
    return world?.nations.find((nation) => nation.id === id);
  }

  function showCapitalNotice(message) {
    clearTimeout(noticeTimer);
    capitalNotice = message;
    syncCapitalTools();
    if (message) noticeTimer = setTimeout(() => {
      capitalNotice = '';
      syncCapitalTools();
    }, 6000);
  }

  function endPlacement(restoreFocus = false) {
    if (placementOwner === null) return;
    const opener = placementOwner === 0 ? element('place-capital') : element('move-capital');
    placementOwner = null;
    breakaway = null;
    if (element('breakaway-dialog').open) element('breakaway-dialog').close();
    map.setPlacement(null);
    const canvas = element('atlas');
    canvas.tabIndex = -1;
    canvas.removeAttribute('aria-describedby');
    element('placement-tools').hidden = true;
    element('map-frame').classList.remove('is-placing');
    element('target-status').textContent = '';
    element('place-capital').setAttribute('aria-pressed', 'false');
    element('move-capital')?.setAttribute('aria-pressed', 'false');
    if (restoreFocus) opener?.focus({ preventScroll: true });
  }

  function beginPlacement(ownerId) {
    if (working || !connected || !world?.worldId) return;
    if (placementOwner === ownerId) { endPlacement(true); return; }
    endPlacement();
    placementOwner = ownerId;
    showCapitalNotice('');
    showMessage('placement-error', '');
    element('placement-tools').hidden = false;
    element('map-frame').classList.add('is-placing');
    const canvas = element('atlas');
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-describedby', 'placement-instruction placement-keys target-status');
    map.setPlacement(ownerId, pickCapitalTile);
    canvas.focus({ preventScroll: true });
    element('map-frame').scrollIntoView({ block: 'nearest' });
  }

  function syncCapitalTools() {
    const missingServer = world && (!world.worldId || typeof map?.setPlacement !== 'function');
    const limitReached = world && world.nations.length >= world.maxNations;
    const place = element('place-capital');
    place.disabled = !world || working || !connected || missingServer || limitReached;
    place.setAttribute('aria-pressed', String(placementOwner === 0));
    let hint = '';
    if (missingServer) hint = 'Reload the page to update the map tools.';
    else if (limitReached) hint = 'This world has reached its limit of ' + world.maxNations + ' nations. Select a nation to move its capital.';
    showMessage('capital-notice', capitalNotice || hint);
    element('cancel-placement').disabled = working;
    const move = element('move-capital');
    if (move) {
      move.disabled = !nationById(selected)?.alive || working || !connected || missingServer;
      move.setAttribute('aria-pressed', String(placementOwner !== null && placementOwner === selected));
    }
    if (placementOwner !== null) {
      const mover = nationById(placementOwner);
      let instruction = 'Click unclaimed land to found a nation, or choose a claimed tile to form a breakaway.';
      if (mover) instruction = mover.land > 1 ? 'Choose another tile in ' + mover.name + ' to move its capital.' :
        mover.name + ' owns only its capital tile. It needs another tile before its capital can move.';
      const label = element('placement-instruction');
      if (label.textContent !== instruction) label.textContent = instruction;
    }
    if (breakaway && element('breakaway-dialog').open) {
      const changed = world.worldId !== breakaway.worldId || world.owners[breakaway.tile] !== breakaway.owner ||
        world.nations.some(n => n.alive && n.capital === breakaway.tile);
      showMessage('breakaway-obsolete', changed ? 'This tile changed while you were choosing. Cancel and select a new location.' : '');
      element('found-breakaway').disabled = working || !connected || changed || limitReached;
      element('breakaway-dialog').querySelector('[data-close]').disabled = working;
    }
  }

  function pickCapitalTile(tile) {
    if (placementOwner === null || working || !connected || breakaway) return;
    const owner = world.owners[tile];
    const capital = world.nations.find(n => n.alive && n.capital === tile);
    let error = '';
    if (!Number.isInteger(tile) || tile < 0 || tile >= world.owners.length) error = 'Choose a tile inside the map.';
    else if (owner < 0) error = 'Capitals need land. Choose a land tile.';
    else if (placementOwner > 0 && owner !== placementOwner) error = 'Choose a tile inside ' + nationById(placementOwner).name + '.';
    else if (capital) error = 'This tile already holds the capital of ' + capital.name + '. Choose a different tile.';
    showMessage('placement-error', error);
    if (error) return;
    const data = { action: placementOwner === 0 ? 'found' : 'capital', tile, owner, worldId: world.worldId };
    if (placementOwner > 0) data.id = placementOwner;
    if (placementOwner === 0 && owner > 0) {
      breakaway = data;
      element('breakaway-description').textContent = 'This transfers one tile from ' + nationById(owner).name +
        ' to a new nation. The new nation will establish its capital here.';
      showMessage('breakaway-error', '');
      element('breakaway-dialog').showModal();
      syncCapitalTools();
      return;
    }
    submitPlacement(data);
  }

  async function submitPlacement(data) {
    const result = await command('/api/control', data, breakaway ? 'breakaway-error' : 'placement-error');
    if (!result) return;
    const id = result.changedNationId ?? result.owners[data.tile];
    endPlacement();
    chooseNation(id);
    const nation = nationById(id);
    if (nation) showCapitalNotice(data.action === 'found' ? nation.name + ' was founded here.' : nation.name + ' moved its capital here.');
    const focusTarget = element('place-capital').disabled ? element('back-list') : element('place-capital');
    focusTarget?.focus({ preventScroll: true });
  }

  function chooseNation(id, focus = false) {
    endPlacement();
    const nation = nationById(id);
    selected = nation ? nation.id : null;
    map?.select(selected);
    element('list-view').hidden = selected !== null;
    element('detail-view').hidden = selected === null;
    if (nation) {
      paintInspector(nation);
      syncCapitalTools();
      if (focus) element('back-list').focus({ preventScroll: true });
    } else if (world) {
      paintRanking();
    }
  }

  function buildRow(nation) {
    const node = make('button', 'nation-row');
    node.type = 'button';
    node.style.setProperty('--flag', nation.color);
    const rank = make('span', 'rank-number');
    const name = make('span', 'country-name', nation.name);
    const share = make('span', 'country-share');
    const value = make('span');
    const track = make('span', 'share-track');
    const bar = make('i');
    track.setAttribute('aria-hidden', 'true');
    track.append(bar);
    share.append(value, track);
    node.append(rank, flag(nation), name, share);
    node.addEventListener('click', () => chooseNation(nation.id, true));
    return { node, rank, name, value, bar };
  }

  function paintRanking() {
    const list = element('nation-list');
    const sorted = world.nations.slice().sort((a, b) => b.land - a.land || a.id - b.id);
    const biggest = Math.max(1, sorted[0]?.land || 0);
    sorted.forEach((nation, index) => {
      let row = rows.get(nation.id);
      if (!row) {
        row = buildRow(nation);
        rows.set(nation.id, row);
      }
      const value = percentage(nation.land).toFixed(1) + '%';
      row.rank.textContent = index + 1;
      row.value.textContent = value;
      row.bar.style.width = Math.round(nation.land / biggest * 100) + '%';
      row.node.classList.toggle('extinct', !nation.alive);
      row.node.title = nation.name + ' · ' + numbers.format(nation.land) + ' tiles';
      row.node.setAttribute('aria-label', 'Inspect ' + nation.name + ', ' + value + ' of all land');
      if (list.children[index] !== row.node) list.insertBefore(row.node, list.children[index] || null);
    });
  }

  function buildInspector(nation) {
    const container = element('detail-view');
    const back = make('button', 'text-button back-list');
    back.id = 'back-list';
    back.type = 'button';
    back.append(icon('list'), document.createTextNode('All nations'));
    back.addEventListener('click', () => {
      const previous = selected;
      chooseNation(null);
      rows.get(previous)?.node.focus({ preventScroll: true });
    });
    const title = make('div', 'detail-title');
    title.append(flag(nation), make('h3', '', nation.name));
    const metrics = make('div', 'metric-grid');
    for (const [id, label] of [['land', 'Territory'], ['population', 'Population'], ['treasury', 'Treasury'], ['strength', 'Strength']]) {
      const item = make('div', 'metric');
      const value = make('strong');
      value.id = 'metric-' + id;
      item.append(make('div', 'metric-label', label), value);
      metrics.append(item);
    }
    container.replaceChildren(back, title, metrics);
    for (const [id, label] of [['policy', 'Current decision'], ['allies', 'Allies'], ['enemies', 'At war with']]) {
      const section = make('div', 'detail-section');
      const content = make(id === 'policy' ? 'p' : 'div', id === 'policy' ? '' : 'relations');
      content.id = 'detail-' + id;
      section.append(make('div', 'details-label', label), content);
      container.append(section);
    }
    const intervene = make('button', 'secondary-button relation-trigger');
    intervene.type = 'button';
    intervene.id = 'intervene';
    intervene.append(icon('alliance'), document.createTextNode('Change relations'));
    intervene.addEventListener('click', openRelations);
    const move = make('button', 'secondary-button');
    move.type = 'button';
    move.id = 'move-capital';
    move.append(icon('spark'), document.createTextNode('Move capital'));
    move.addEventListener('click', () => beginPlacement(nation.id));
    const actions = make('div', 'inspector-actions');
    actions.append(move, intervene);
    container.append(actions);
    detailId = nation.id;
  }

  function paintInspector(nation) {
    if (detailId !== nation.id) buildInspector(nation);
    element('metric-land').textContent = numbers.format(nation.land) + ' tiles';
    for (const key of ['population', 'treasury', 'strength']) {
      element('metric-' + key).textContent = numbers.format(Math.round(nation[key]));
    }
    element('detail-policy').textContent = nation.alive ? nation.policy : 'This nation has lost its territory.';
    for (const key of ['allies', 'enemies']) {
      const container = element('detail-' + key);
      const ids = nation[key] || [];
      const signature = ids.join(',');
      if (container.dataset.ids === signature) continue;
      container.dataset.ids = signature;
      const members = ids.map(nationById).filter(Boolean).map((other) => {
        const button = make('button', 'relation-pill', other.name);
        button.type = 'button';
        button.addEventListener('click', () => chooseNation(other.id, true));
        return button;
      });
      container.replaceChildren(...(members.length ? members : [make('span', 'none', 'None')]));
    }
    element('intervene').disabled = !nation.alive || world.nations.filter((n) => n.alive).length < 2 || working || !connected;
  }

  function paintEvents(list, items) {
    const key = JSON.stringify(items);
    if (eventKeys.get(list) === key) return;
    eventKeys.set(list, key);
    const entries = items.map((event) => {
      const row = make('li', 'event-row');
      const [symbol, color] = eventIcons[event.kind] || ['book', '#d3be96'];
      const emblem = make('span', 'event-emblem');
      emblem.style.setProperty('--event-color', color);
      emblem.title = event.kind;
      emblem.append(icon(symbol));
      row.append(emblem, make('span', 'event-text', event.text), make('span', 'event-date', dateText(event.month, true)));
      return row;
    });
    list.replaceChildren(...(entries.length ? entries : [make('li', 'event-empty', 'Events appear as the world develops.')]));
  }

  function syncControls() {
    const unavailable = !world || working || !connected;
    element('new-world').disabled = unavailable;
    element('toggle').disabled = unavailable;
    element('step').disabled = unavailable || world.running;
    element('step').title = world?.running ? 'Pause to advance one month' : 'Advance one month';
    for (const button of document.querySelectorAll('[data-speed]')) {
      button.disabled = unavailable;
      button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === world?.speed));
    }
    element('show-chronicle').disabled = !world;
    element('generate').disabled = unavailable;
    if (world && selected !== null) paintInspector(nationById(selected));
    syncCapitalTools();
    if (element('relations-dialog').open) updateRelations();
    if (!world) return;
    const playText = world.running ? 'Pause' : 'Play';
    const toggle = element('toggle');
    toggle.setAttribute('aria-label', playText + ' simulation');
    toggle.title = playText + ' simulation';
    toggle.querySelector('use').setAttribute('href', '#i-' + (world.running ? 'pause' : 'play'));
    toggle.querySelector('span').textContent = playText;
    if (connected) displayStatus(world.running ? 'running' : 'paused', world.running ? 'Running' : 'Paused');
  }

  function display(snapshot, forcedReset = false) {
    const reset = forcedReset || !world || snapshot.seed !== world.seed || snapshot.month < world.month ||
      snapshot.worldId !== world.worldId || snapshot.width !== world.width || snapshot.height !== world.height ||
      snapshot.nations.length < world.nations.length;
    world = snapshot;
    connected = true;
    if (reset) {
      endPlacement();
      clearTimeout(noticeTimer);
      capitalNotice = '';
      selected = null;
      detailId = null;
      relationSource = null;
      rows.clear();
      element('nation-list').replaceChildren();
      landCells = snapshot.terrain.reduce((total, tile) => total + Number(tile > 0), 0);
      if (element('relations-dialog').open) element('relations-dialog').close();
    }
    element('map-title').textContent = world.seed;
    element('map-title').title = world.seed;
    element('date').textContent = dateText(world.month);
    element('nation-count').textContent = world.nations.filter((nation) => nation.alive).length;
    element('save-error').hidden = !world.saveWarning;
    map.setWorld(world);
    if (placementOwner > 0 && !nationById(placementOwner)?.alive) {
      endPlacement();
      showCapitalNotice('This nation has lost its territory.');
    } else if (placementOwner === 0 && world.nations.length >= world.maxNations) {
      endPlacement();
    }
    if (reset) {
      map.resetView();
      chooseNation(null);
    } else if (selected === null) {
      paintRanking();
    }
    paintEvents(element('recent-events'), world.events.slice(0, 3));
    if (element('chronicle-dialog').open) paintEvents(element('all-events'), world.events);
    syncControls();
  }

  function setOptions(select, choices) {
    const signature = JSON.stringify(choices);
    if (select.dataset.signature === signature) return;
    const previous = select.value;
    select.dataset.signature = signature;
    select.replaceChildren(...choices.map(([value, label]) => new Option(label, String(value))));
    if (choices.some(([value]) => String(value) === previous)) select.value = previous;
  }

  function openRelations() {
    relationSource = selected;
    showMessage('relation-error', '');
    element('relations-dialog').showModal();
    updateRelations();
  }

  function updateRelations() {
    const source = nationById(relationSource);
    const targetSelect = element('counterpart');
    const choiceSelect = element('new-relation');
    element('relations-source').textContent = source ? 'Act on behalf of ' + source.name + '.' : '';
    const targets = source?.alive ? world.nations.filter((n) => n.alive && n.id !== source.id) : [];
    setOptions(targetSelect, targets.map((n) => [n.id, n.name]));
    const targetId = Number(targetSelect.value);
    if (!targets.length) {
      element('current-relation').textContent = 'Two surviving nations are needed to change relations.';
      setOptions(choiceSelect, []);
      element('change-relation').disabled = true;
      return;
    }
    const current = source.enemies.includes(targetId) ? 'war' : source.allies.includes(targetId) ? 'alliance' : 'peace';
    const borders = (source.neighbors || []).includes(targetId);
    const available = ['peace', 'alliance', 'war'].filter((v) => v !== current && (v !== 'war' || borders));
    setOptions(choiceSelect, available.map((v) => [v, current === 'alliance' && v === 'peace' ? 'End alliance' : changes[v]]));
    const relationText = current === 'alliance' ? 'These nations are allied.' : current === 'war' ? 'These nations are at war.' : 'These nations are at peace.';
    element('current-relation').textContent = relationText + (borders || current === 'war' ? '' : ' Only neighbors can declare war.');
    element('change-relation').disabled = working || !connected || !available.length;
  }

  function disconnect(reason) {
    connected = false;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      pending = null;
    }
    displayStatus('offline', 'Disconnected');
    showMessage('connection-error', reason);
    syncControls();
  }

  function connect() {
    if (leaving || (socket && socket.readyState < WebSocket.CLOSING)) return;
    clearTimeout(reconnectTimer);
    const peer = new WebSocket('wss://api.bezelsnake.io/ages-of-conflict/ws');
    socket = peer;
    handshakeTimer = setTimeout(() => peer.close(), 12000);
    peer.onopen = () => peer.send(JSON.stringify({ type:'hello', key }));
    peer.onmessage = event => {
      if (peer !== socket) return;
      try {
        const message = JSON.parse(event.data);
        if (message.type === 'state') {
          clearTimeout(handshakeTimer);
          retryMs = 1000;
          showMessage('connection-error', '');
          display(message.state);
          if (pending && message.seq === pending.seq) {
            clearTimeout(pending.timer);
            pending.resolve({ ...message.state, changedNationId:message.changedNationId });
            pending = null;
          }
        } else if (message.type === 'tick') {
          if (!world || world.worldId !== message.worldId || message.revision !== world.revision + 1) {
            peer.close();
            return;
          }
          const owners = message.changes.length ? world.owners.slice() : world.owners;
          for (let i = 0; i < message.changes.length; i += 2) owners[message.changes[i]] = message.changes[i+1];
          display({ ...world, owners, nations:message.nations, events:message.events || world.events, revision:message.revision, month:message.month, saveWarning:message.saveWarning });
        } else if (message.type === 'error' && pending && message.seq === pending.seq) {
          clearTimeout(pending.timer);
          pending.reject(new Error(message.error));
          pending = null;
        }
      } catch { peer.close(); }
    };
    peer.onclose = event => {
      if (peer !== socket) return;
      clearTimeout(handshakeTimer);
      disconnect(event.reason || 'Connection lost. Reconnecting to your world…');
      if (!leaving) {
        reconnectTimer = setTimeout(connect, retryMs + Math.random()*500);
        retryMs = Math.min(15000, retryMs * 2);
      }
    };
  }

  async function command(path, data, errorBox = 'connection-error') {
    if (working || !connected || socket.readyState !== WebSocket.OPEN) return false;
    working = true;
    syncControls();
    showMessage(errorBox, '');
    try {
      const seq = ++sequence;
      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending = null;
          socket.close();
          reject(new Error('The response timed out. Reconnecting to check your world.'));
        }, 12000);
        pending = { seq, timer, resolve, reject };
        socket.send(JSON.stringify({ type:'command', seq, data:path === '/api/new' ? { ...data, action:'new' } : data, worldId:world.worldId }));
      });
      return result;
    } catch (error) {
      showMessage(errorBox, error.message);
      return false;
    } finally {
      working = false;
      syncControls();
    }
  }

  function randomSeed() {
    const first = ['Amber', 'Silver', 'North', 'West', 'Ash', 'Wind', 'Star', 'Reed', 'Elder', 'Cedar', 'Moss', 'Sun', 'Oak', 'Mist'];
    const last = ['haven', 'reach', 'mere', 'fall', 'vale', 'gate', 'crest', 'bourne', 'cairn', 'ford', 'wold', 'shore'];
    const values = crypto.getRandomValues(new Uint32Array(3));
    return first[values[0] % first.length] + last[values[1] % last.length] + ' ' + (100 + values[2] % 900);
  }

  function bind() {
    element('place-capital').addEventListener('click', () => beginPlacement(0));
    element('cancel-placement').addEventListener('click', () => endPlacement(true));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && placementOwner !== null && !working && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        endPlacement(true);
      }
    });
    element('atlas').addEventListener('atlas-target', (event) => {
      if (placementOwner === null || !world) return;
      const tile = event.detail.tile;
      if (!Number.isInteger(tile) || tile < 0 || tile >= world.owners.length) return;
      const owner = world.owners[tile];
      const capital = world.nations.find(n => n.alive && n.capital === tile);
      let description = owner < 0 ? 'Water' : owner === 0 ? 'Unclaimed land' : nationById(owner).name;
      if (capital) description += ', existing capital';
      else if (placementOwner === 0 && owner > 0) description += ', breakaway available';
      else description += event.detail.valid ? ', eligible' : ', unavailable';
      element('target-status').textContent = 'Column ' + (tile % world.width + 1) + ', row ' +
        (Math.floor(tile / world.width) + 1) + '. ' + description + '.';
    });
    element('breakaway-dialog').addEventListener('cancel', (event) => { if (working) event.preventDefault(); });
    element('breakaway-dialog').addEventListener('close', () => { breakaway = null; });
    element('breakaway-form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (breakaway && !element('found-breakaway').disabled) submitPlacement(breakaway);
    });
    document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => element(button.dataset.close).close()));
    document.querySelectorAll('dialog').forEach((dialog) => dialog.addEventListener('click', (event) => {
      if (event.target === dialog && !(dialog.id === 'breakaway-dialog' && working)) dialog.close();
    }));
    document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => {
      map?.setMode(button.dataset.mode);
      element('neutral-key').hidden = element('neutral-label').hidden = button.dataset.mode !== 'political';
      document.querySelectorAll('[data-mode]').forEach((other) => other.setAttribute('aria-pressed', String(button === other)));
    }));
    element('zoom-in').addEventListener('click', () => map?.zoomBy(1.35));
    element('zoom-out').addEventListener('click', () => map?.zoomBy(1 / 1.35));
    element('fit').addEventListener('click', () => map?.resetView());
    element('toggle').addEventListener('click', () => command('/api/control', { action: world.running ? 'pause' : 'play' }));
    element('step').addEventListener('click', () => command('/api/control', { action: 'step' }));
    document.querySelectorAll('[data-speed]').forEach((button) => button.addEventListener('click', () => {
      command('/api/control', { action: 'speed', speed: Number(button.dataset.speed) });
    }));
    element('show-chronicle').addEventListener('click', () => {
      paintEvents(element('all-events'), world.events);
      element('chronicle-dialog').showModal();
    });
    element('new-world').addEventListener('click', () => {
      showMessage('new-error', '');
      element('seed').value = randomSeed();
      element('seed').setCustomValidity('');
      element('count').value = world.nations.length;
      element('count-value').value = element('count').value;
      element('new-dialog').showModal();
      element('seed').select();
    });
    element('roll').addEventListener('click', () => {
      element('seed').value = randomSeed();
      element('seed').setCustomValidity('');
    });
    element('seed').addEventListener('input', () => element('seed').setCustomValidity(''));
    element('count').addEventListener('input', () => { element('count-value').value = element('count').value; });
    element('world-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const seed = element('seed').value.trim();
      if (!seed) {
        element('seed').setCustomValidity('Enter a world seed.');
        element('seed').reportValidity();
        return;
      }
      const created = await command('/api/new', { seed, count: Number(element('count').value) }, 'new-error');
      if (created) element('new-dialog').close();
    });
    element('counterpart').addEventListener('change', () => { showMessage('relation-error', ''); updateRelations(); });
    element('relations-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = { action: 'relation', a: relationSource, b: Number(element('counterpart').value), status: element('new-relation').value };
      if (await command('/api/control', data, 'relation-error')) element('relations-dialog').close();
    });
    window.addEventListener('pagehide', () => {
      leaving = true;
      clearTimeout(reconnectTimer);
      socket?.close();
    });
    window.addEventListener('pageshow', event => {
      leaving = false;
      if (event.persisted) connect();
    });
  }

  if (location.protocol === 'file:') {
    displayStatus('offline', 'Offline');
    element('map-title').textContent = 'Open BezelSnake to play';
    showMessage('connection-error', 'Open this game from the Other Games tray on bezelsnake.io.');
    return;
  }
  try {
    map = new AtlasMap(element('atlas'), (id) => chooseNation(id));
  } catch {
    displayStatus('offline', 'Unavailable');
    showMessage('connection-error', 'The map could not load. Check that atlas-map.js is in the same folder and reload the page.');
    return;
  }
  bind();
  try {
    key = localStorage.getItem('bezelsnake.atlas.world-key.v1');
    if (!key || !/^[a-f0-9]{64}$/.test(key)) {
      key = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2,'0')).join('');
      localStorage.setItem('bezelsnake.atlas.world-key.v1', key);
    }
  } catch {
    disconnect('Allow this site to store data so it can save and reopen your world.');
    return;
  }
  connect();
})();
