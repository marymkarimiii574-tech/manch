import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GAME_FILE = path.join(ROOT, 'index.html');
const ONLINE_FILE = path.join(ROOT, 'online.html');
const WEB_DIR = path.join(__dirname, 'web');
const ICONS_DIR = path.join(ROOT, 'icons');
const MANIFEST = {
  name: 'منچ — بازی تخته‌ای ایرانی',
  short_name: 'منچ',
  description: 'بازی منچ چهار نفره، آنلاین و آفلاین — قابل نصب روی اندروید و آیفون',
  lang: 'fa',
  dir: 'rtl',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'portrait',
  background_color: '#240c10',
  theme_color: '#240c10',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';

// ---------------------------------------------------------------- ludo rules

const TRACK_CELLS = 52;
const HOME_POS = 56;
const SAFE_RING = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const STARTS = [0, 13, 26, 39];
const CANON = { 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3] };

function newGame(active) {
  const a = [...active].sort((x, y) => x - y);
  return {
    active: a,
    pieces: [[-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]],
    turn: a[0],
    dice: 0,
    six_streak: 0,
    finished: [],
    game_over: false,
  };
}

function ringIndex(seat, pos) {
  return (STARTS[seat] + pos) % TRACK_CELLS;
}

function nextActiveSeat(s, from) {
  const idx = s.active.indexOf(from);
  if (idx === -1) return s.active[0];
  for (let step = 1; step <= s.active.length; step++) {
    const seat = s.active[(idx + step) % s.active.length];
    if (!s.finished.includes(seat)) return seat;
  }
  return from;
}

function movablePieces(s, seat, die) {
  const out = [];
  if (die <= 0 || seat < 0 || seat >= 4) return out;
  for (let p = 0; p < 4; p++) {
    const pos = s.pieces[seat][p];
    if (pos === HOME_POS) continue;
    if (pos === -1) {
      if (die === 6) out.push(p);
    } else if (pos + die <= HOME_POS) {
      out.push(p);
    }
  }
  return out;
}

function rollDice(s, seat, forcedDie) {
  const die = forcedDie >= 1 && forcedDie <= 6 ? forcedDie : 1 + Math.floor(Math.random() * 6);
  s.dice = die;
  if (die === 6) s.six_streak += 1;
  else s.six_streak = 0;
  const result = { seat, die, forfeit: false, pass: false, movable: [], turn: s.turn, six_streak: s.six_streak };
  if (s.six_streak >= 3) {
    result.forfeit = true;
    s.six_streak = 0;
    s.dice = 0;
    s.turn = nextActiveSeat(s, seat);
    result.turn = s.turn;
    result.six_streak = 0;
    return result;
  }
  const mv = movablePieces(s, seat, die);
  result.movable = mv;
  if (mv.length === 0) {
    result.pass = true;
    s.six_streak = 0;
    s.dice = 0;
    s.turn = nextActiveSeat(s, seat);
    result.turn = s.turn;
    result.six_streak = 0;
  }
  return result;
}

function applyMove(s, seat, piece) {
  const die = s.dice;
  const oldPos = s.pieces[seat][piece];
  const newPos = oldPos === -1 ? 0 : oldPos + die;
  const captured = [];
  if (newPos <= 50) {
    const ridx = ringIndex(seat, newPos);
    if (!SAFE_RING.has(ridx)) {
      for (const s2 of s.active) {
        if (s2 === seat) continue;
        for (let p2 = 0; p2 < 4; p2++) {
          const pos2 = s.pieces[s2][p2];
          if (pos2 >= 0 && pos2 <= 50 && ringIndex(s2, pos2) === ridx) {
            captured.push([s2, p2, pos2]);
            s.pieces[s2][p2] = -1;
          }
        }
      }
    }
  }
  s.pieces[seat][piece] = newPos;
  const reachedHome = newPos === HOME_POS;
  let extra = die === 6 || reachedHome || captured.length > 0;
  let finishedNow = false;
  if (!s.finished.includes(seat) && s.pieces[seat].every((p) => p === HOME_POS)) {
    s.finished.push(seat);
    finishedNow = true;
    extra = false;
  }
  if (finishedNow) {
    if (s.finished.length >= s.active.length - 1) {
      for (const s3 of s.active) if (!s.finished.includes(s3)) s.finished.push(s3);
      s.game_over = true;
    }
  }
  if (s.game_over) {
    s.turn = -1;
    s.dice = 0;
    s.six_streak = 0;
  } else if (extra) {
    s.dice = 0;
    s.turn = seat;
  } else {
    s.six_streak = 0;
    s.dice = 0;
    s.turn = nextActiveSeat(s, seat);
  }
  return {
    seat,
    piece,
    from: oldPos,
    to: newPos,
    die,
    captured,
    extra,
    finished_now: finishedNow,
    game_over: s.game_over,
    ranking: [...s.finished],
    turn: s.turn,
    six_streak: s.six_streak,
  };
}

function cloneState(s) {
  return JSON.parse(JSON.stringify(s));
}

function captureRisk(s, seat, pos) {
  const ridx = ringIndex(seat, pos);
  let risk = 0;
  for (const s2 of s.active) {
    if (s2 === seat) continue;
    for (let p2 = 0; p2 < 4; p2++) {
      const pos2 = s.pieces[s2][p2];
      if (pos2 >= 0 && pos2 <= 50) {
        const r2 = ringIndex(s2, pos2);
        const dist = (ridx - r2 + TRACK_CELLS) % TRACK_CELLS;
        if (dist >= 1 && dist <= 6) risk += 1;
      }
    }
  }
  return risk;
}

function aiChoose(s, seat, die, legal) {
  let best = legal[0];
  let bestScore = -1e9;
  for (const piece of legal) {
    const sim = cloneState(s);
    sim.dice = die;
    const res = applyMove(sim, seat, piece);
    let score = 0;
    for (const c of res.captured) score += 90 + c[2] * 2.2;
    if (res.captured.length > 0) score += 25;
    if (res.to === HOME_POS) score += 85;
    if (res.from === -1) score += 42;
    score += res.to * 1.1;
    if (res.to > 50) score += 18;
    if (res.to >= 0 && res.to <= 50) {
      const ridx = ringIndex(seat, res.to);
      if (SAFE_RING.has(ridx)) score += 14;
      else score -= captureRisk(sim, seat, res.to) * (5 + res.to * 0.35);
      if (res.from >= 0 && res.from <= 50) {
        const or = ringIndex(seat, res.from);
        if (!SAFE_RING.has(or)) score += captureRisk(s, seat, res.from) * (2 + res.from * 0.12);
      }
      for (let p2 = 0; p2 < 4; p2++) {
        if (p2 !== piece && sim.pieces[seat][p2] === res.to) score += 4;
      }
    }
    score += Math.random() * 0.6;
    if (score > bestScore) {
      bestScore = score;
      best = piece;
    }
  }
  return best;
}

// ---------------------------------------------------------------- rooms

const rooms = new Map();
const clients = new Set();

function log(...a) {
  console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
}

function seatForSlot(room, slot) {
  const arr = CANON[room.seats] || CANON[4];
  return arr[slot] ?? slot;
}

function roomPlayersPublic(room) {
  return room.players.map((p) => ({
    slot: p.slot,
    seat: seatForSlot(room, p.slot),
    name: p.name,
    connected: p.connected,
    is_bot: p.is_bot,
    is_host: p.is_host,
  }));
}

function sendRoom(room, obj) {
  for (const p of room.players) {
    if (p.ws && !p.ws.closed) p.ws.send(obj);
  }
}

function broadcastRoom(room) {
  sendRoom(room, { type: 'room', code: room.code, seats: room.seats, players: roomPlayersPublic(room) });
}

function newCode() {
  for (let i = 0; i < 300; i++) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return null;
}

function sendStart(room) {
  const players = roomPlayersPublic(room);
  for (const p of room.players) {
    if (p.ws && !p.ws.closed) {
      p.ws.send({
        type: 'start',
        seat: seatForSlot(room, p.slot),
        seats: room.seats,
        players,
        state: room.state,
      });
    }
  }
}

function startGame(room) {
  const active = (CANON[room.seats] || CANON[4]).slice(0, room.players.length);
  room.state = newGame(active);
  room.started = true;
  room.cleanupAt = 0;
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
  sendStart(room);
  scheduleBotIfNeeded(room, 700);
}

function scheduleBotIfNeeded(room, delay = 650) {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
  if (!room.started || !room.state || room.state.game_over) return;
  const turnSeat = room.state.turn;
  const player = room.players.find((p) => seatForSlot(room, p.slot) === turnSeat);
  if (!player || !player.is_bot) return;
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (!rooms.has(room.code) || !room.started || !room.state || room.state.game_over) return;
    const s = room.state;
    const seat = s.turn;
    const bp = room.players.find((p) => seatForSlot(room, p.slot) === seat);
    if (!bp || !bp.is_bot) return;
    if (s.dice === 0) {
      const res = rollDice(s, seat);
      sendRoom(room, {
        type: 'rolled',
        seat,
        die: res.die,
        forfeit: res.forfeit,
        pass: res.pass,
        movable: res.movable,
        turn: res.turn,
        six_streak: res.six_streak,
      });
      scheduleBotIfNeeded(room, res.forfeit || res.pass ? 800 : 650);
    } else {
      const legal = movablePieces(s, seat, s.dice);
      if (!legal.length) {
        scheduleBotIfNeeded(room, 500);
        return;
      }
      const piece = aiChoose(s, seat, s.dice, legal);
      const res = applyMove(s, seat, piece);
      sendRoom(room, {
        type: 'moved',
        seat,
        piece,
        from: res.from,
        to: res.to,
        die: res.die,
        captured: res.captured,
        extra: res.extra,
        finished_now: res.finished_now,
        game_over: res.game_over,
        ranking: res.ranking,
        turn: res.turn,
        state: s,
      });
      scheduleBotIfNeeded(room, 650);
    }
  }, delay);
}

function leaveRoom(client) {
  const room = client.room;
  const player = client.player;
  client.room = null;
  client.player = null;
  if (!room || !player) return;
  if (!room.started) {
    room.players = room.players.filter((p) => p !== player);
    if (room.players.length === 0) {
      if (room.botTimer) clearTimeout(room.botTimer);
      rooms.delete(room.code);
      log('room closed', room.code);
      return;
    }
    room.players.sort((a, b) => a.slot - b.slot);
    room.players.forEach((p, i) => {
      p.slot = i;
      p.name = i === 0 ? 'میزبان' : 'بازیکن ' + (i + 1);
      p.is_host = i === 0;
    });
    broadcastRoom(room);
  } else {
    if (player.ws === client) {
      player.ws = null;
      player.connected = false;
    }
    broadcastRoom(room);
    if (!room.players.some((p) => p.connected && !p.is_bot)) {
      if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
      room.cleanupTimer = setTimeout(() => {
        if (!rooms.has(room.code)) return;
        if (!room.players.some((p) => p.connected && !p.is_bot)) {
          if (room.botTimer) clearTimeout(room.botTimer);
          rooms.delete(room.code);
          log('room expired', room.code);
        }
      }, 120000);
    }
  }
}

function handleMessage(client, msg) {
  switch (msg.type) {
    case 'create': {
      leaveRoom(client);
      const code = newCode();
      if (!code) {
        client.send({ type: 'error', message: 'server_busy' });
        return;
      }
      const token = crypto.randomBytes(12).toString('hex');
      const room = {
        code,
        seats: 4,
        players: [],
        started: false,
        state: null,
        botTimer: null,
        cleanupTimer: null,
      };
      const player = { slot: 0, token, name: 'میزبان', ws: client, connected: true, is_bot: false, is_host: true };
      room.players.push(player);
      rooms.set(code, room);
      client.room = room;
      client.player = player;
      client.send({
        type: 'created',
        code,
        seat: seatForSlot(room, 0),
        token,
        seats: room.seats,
        players: roomPlayersPublic(room),
        is_host: true,
      });
      log('room created', code);
      return;
    }
    case 'join': {
      const code = String(msg.code || '');
      const room = rooms.get(code);
      if (!room) {
        client.send({ type: 'error', message: 'room_not_found' });
        return;
      }
      if (client.room && client.room !== room) leaveRoom(client);
      const token = typeof msg.token === 'string' ? msg.token : '';
      if (token) {
        const existing = room.players.find((p) => p.token === token && !p.is_bot);
        if (existing) {
          if (existing.ws && existing.ws !== client) {
            const old = existing.ws;
            old.room = null;
            old.player = null;
            try {
              old.close(1000);
            } catch {}
          }
          existing.ws = client;
          existing.connected = true;
          client.room = room;
          client.player = existing;
          if (room.cleanupTimer) {
            clearTimeout(room.cleanupTimer);
            room.cleanupTimer = null;
          }
          client.send({
            type: 'joined',
            code,
            seat: seatForSlot(room, existing.slot),
            token: existing.token,
            seats: room.seats,
            players: roomPlayersPublic(room),
            started: room.started,
            state: room.started ? room.state : null,
          });
          broadcastRoom(room);
          log('reconnected', code, existing.slot);
          return;
        }
      }
      if (room.started) {
        const target = room.players.find((p) => !p.is_bot && !p.connected);
        if (target) {
          const newToken = crypto.randomBytes(12).toString('hex');
          target.token = newToken;
          target.ws = client;
          target.connected = true;
          client.room = room;
          client.player = target;
          client.send({
            type: 'joined',
            code,
            seat: seatForSlot(room, target.slot),
            token: newToken,
            seats: room.seats,
            players: roomPlayersPublic(room),
            started: true,
            state: room.state,
          });
          broadcastRoom(room);
          log('takeover', code, target.slot);
          return;
        }
        client.send({ type: 'error', message: 'game_started' });
        return;
      }
      if (room.players.length >= room.seats) {
        client.send({ type: 'error', message: 'room_full' });
        return;
      }
      const slot = room.players.length;
      const newToken = crypto.randomBytes(12).toString('hex');
      const player = {
        slot,
        token: newToken,
        name: slot === 0 ? 'میزبان' : 'بازیکن ' + (slot + 1),
        ws: client,
        connected: true,
        is_bot: false,
        is_host: slot === 0,
      };
      room.players.push(player);
      client.room = room;
      client.player = player;
      client.send({
        type: 'joined',
        code,
        seat: seatForSlot(room, slot),
        token: newToken,
        seats: room.seats,
        players: roomPlayersPublic(room),
        started: false,
        state: null,
      });
      broadcastRoom(room);
      log('room joined', code, slot);
      return;
    }
    case 'set_seats': {
      const room = client.room;
      const p = client.player;
      if (!room || !p || !p.is_host || room.started) return;
      const n = Number(msg.seats);
      if (![2, 3, 4].includes(n) || n < room.players.length) return;
      room.seats = n;
      broadcastRoom(room);
      return;
    }
    case 'start': {
      const room = client.room;
      const p = client.player;
      if (!room || !p || !p.is_host || room.started) return;
      if (room.players.length !== room.seats) {
        client.send({ type: 'error', message: 'not_enough_players' });
        return;
      }
      startGame(room);
      log('game started', room.code);
      return;
    }
    case 'roll': {
      const room = client.room;
      const p = client.player;
      if (!room || !p || !room.started || !room.state || room.state.game_over) return;
      const seat = seatForSlot(room, p.slot);
      const s = room.state;
      if (s.turn !== seat || s.dice !== 0) return;
      const res = rollDice(s, seat);
      sendRoom(room, {
        type: 'rolled',
        seat,
        die: res.die,
        forfeit: res.forfeit,
        pass: res.pass,
        movable: res.movable,
        turn: res.turn,
        six_streak: res.six_streak,
      });
      if (res.forfeit || res.pass) scheduleBotIfNeeded(room, 800);
      return;
    }
    case 'move': {
      const room = client.room;
      const p = client.player;
      if (!room || !p || !room.started || !room.state || room.state.game_over) return;
      const seat = seatForSlot(room, p.slot);
      const s = room.state;
      if (s.turn !== seat || s.dice <= 0) return;
      const piece = Number(msg.piece);
      if (!Number.isInteger(piece) || piece < 0 || piece > 3) return;
      const legal = movablePieces(s, seat, s.dice);
      if (!legal.includes(piece)) return;
      const res = applyMove(s, seat, piece);
      sendRoom(room, {
        type: 'moved',
        seat,
        piece,
        from: res.from,
        to: res.to,
        die: res.die,
        captured: res.captured,
        extra: res.extra,
        finished_now: res.finished_now,
        game_over: res.game_over,
        ranking: res.ranking,
        turn: res.turn,
        state: s,
      });
      scheduleBotIfNeeded(room, 500);
      return;
    }
    case 'restart': {
      const room = client.room;
      const p = client.player;
      if (!room || !p || !p.is_host || !room.started || !room.state || !room.state.game_over) return;
      startGame(room);
      log('game restarted', room.code);
      return;
    }
    case 'fill_bot': {
      const room = client.room;
      const p = client.player;
      if (!room || !p || !p.is_host || !room.started || !room.state) return;
      const seat = Number(msg.seat);
      const target = room.players.find((pp) => seatForSlot(room, pp.slot) === seat);
      if (!target || target.is_bot || target.connected) return;
      target.is_bot = true;
      target.token = '';
      broadcastRoom(room);
      log('seat converted to bot', room.code, seat);
      scheduleBotIfNeeded(room, 500);
      return;
    }
    case 'reaction': {
      const room = client.room;
      const p = client.player;
      if (!room || !p || !room.started) return;
      const text = String(msg.text || '').slice(0, 24);
      if (!text) return;
      sendRoom(room, { type: 'reaction', seat: seatForSlot(room, p.slot), text });
      return;
    }
    case 'leave': {
      leaveRoom(client);
      return;
    }
    case 'ping': {
      client.send({ type: 'pong' });
      return;
    }
  }
}

// ---------------------------------------------------------------- HTTP

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, clients: clients.size }));
    return;
  }
  if (url.pathname === '/manifest.webmanifest') {
    res.writeHead(200, { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(JSON.stringify(MANIFEST));
    return;
  }
  if (url.pathname === '/sw.js') {
    fs.readFile(path.join(__dirname, 'sw.js'), (err, data) => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('sw.js not found');
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-cache',
        'service-worker-allowed': '/',
        'content-length': data.length,
      });
      res.end(data);
    });
    return;
  }
  if (/^\/icon-(180|192|512|maskable-512)\.png$/.test(url.pathname)) {
    fs.readFile(path.join(ICONS_DIR, url.pathname.slice(1)), (err, data) => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('icon not found');
        return;
      }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400', 'content-length': data.length });
      res.end(data);
    });
    return;
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    const file = fs.existsSync(ONLINE_FILE) ? ONLINE_FILE : GAME_FILE;
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('game files not found next to server folder');
        return;
      }
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'content-length': data.length,
      });
      res.end(data);
    });
    return;
  }
  if (url.pathname.startsWith('/web/')) {
    const rel = url.pathname.slice('/web/'.length);
    if (rel.includes('..') || rel.includes('\\')) {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('bad path');
      return;
    }
    const filePath = path.join(WEB_DIR, rel);
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.bin': 'application/octet-stream',
      '.png': 'image/png',
    };
    const isPart = rel.startsWith('wasm/') || rel.startsWith('pck/');
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'content-type': types[ext] || 'application/octet-stream',
        'cache-control': isPart ? 'public, max-age=31536000, immutable' : 'no-cache',
        'content-length': data.length,
      });
      res.end(data);
    });
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

// ---------------------------------------------------------------- WebSocket (RFC 6455, no deps)

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

class Client {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.fragChunks = [];
    this.room = null;
    this.player = null;
    this.closed = false;
    this.lastSeen = Date.now();
    clients.add(this);
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.onClose());
    socket.on('error', () => this.onClose());
    socket.setTimeout(0);
  }

  onData(chunk) {
    this.lastSeen = Date.now();
    this.buf = Buffer.concat([this.buf, chunk]);
    while (true) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const big = this.buf.readBigUInt64BE(2);
        if (big > 1024n * 1024n) {
          this.destroy();
          return;
        }
        len = Number(big);
        offset = 10;
      }
      if (len > 64 * 1024) {
        this.destroy();
        return;
      }
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < offset + maskLen + len) return;
      let payload = this.buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = this.buf.subarray(offset, offset + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      } else {
        payload = Buffer.from(payload);
      }
      this.buf = this.buf.subarray(offset + maskLen + len);
      this.onFrame(fin, opcode, payload);
    }
  }

  onFrame(fin, opcode, payload) {
    if (opcode === 0x8) {
      this.close(1000);
      return;
    }
    if (opcode === 0x9) {
      this.write(0xa, payload);
      return;
    }
    if (opcode === 0xa) {
      this.lastSeen = Date.now();
      return;
    }
    if (opcode === 0x1 || opcode === 0x2) {
      this.fragOpcode = opcode;
      this.fragChunks = [payload];
    } else if (opcode === 0x0) {
      this.fragChunks.push(payload);
    } else {
      return;
    }
    if (!fin) return;
    const full = this.fragChunks.length === 1 ? this.fragChunks[0] : Buffer.concat(this.fragChunks);
    this.fragChunks = [];
    if (this.fragOpcode === 0x1) this.onMessage(full.toString('utf8'));
  }

  onMessage(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
    handleMessage(this, msg);
  }

  write(opcode, payload) {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(encodeFrame(opcode, payload));
    } catch {
      this.destroy();
    }
  }

  send(obj) {
    this.write(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
  }

  close(code = 1000) {
    if (this.closed) return;
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code, 0);
    this.write(0x8, body);
    this.socket.end();
    this.onClose();
  }

  destroy() {
    try {
      this.socket.destroy();
    } catch {}
    this.onClose();
  }

  onClose() {
    if (this.closed) return;
    this.closed = true;
    clients.delete(this);
    if (this.room && this.player && this.player.ws === this) leaveRoom(this);
  }
}

server.on('upgrade', (req, socket) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    socket.destroy();
    return;
  }
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  const upgrade = String(req.headers.upgrade || '').toLowerCase();
  if (!key || upgrade !== 'websocket') {
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.setNoDelay(true);
  new Client(socket);
});

setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (now - c.lastSeen > 90000) {
      c.destroy();
      continue;
    }
    c.write(0x9, Buffer.alloc(0));
  }
}, 25000);

server.listen(PORT, HOST, () => {
  log(`MANCH server listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  log(`serving ${GAME_FILE}`);
});
