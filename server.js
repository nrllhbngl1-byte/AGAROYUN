const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(express.static(path.join(__dirname, 'public')));

// Oyun Sabitleri
const WORLD_SIZE = 4200;
const TICK_RATE = 30;
const FOOD_COUNT = 1800;
const VIRUS_COUNT = 28;
const BOT_COUNT = 12;
const MAX_CELLS = 16;
const START_MASS = 36;
const MIN_SPLIT_MASS = 36;
const MIN_EJECT_MASS = 32;
const EJECT_MASS = 13;
const EJECT_LOSS = 15;
const MERGE_BASE_TIME = 15; // saniye

const COLORS = [
  '#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE',
  '#30B0C7', '#32ADE6', '#007AFF', '#5856D6', '#AF52DE',
  '#FF2D55', '#A2845E', '#10B981', '#F43F5E', '#8B5CF6'
];

const BOT_NAMES = [
  'Kral', 'Gölge', 'Alfa', 'Efsane', 'Avcı', 'Fırtına',
  'Kartal', 'Ejder', 'Bozkurt', 'Zehir', 'Kaos', 'Kasırga',
  'Titan', 'Kuzgun', 'Pars', 'Şimşek', 'Valkür', 'Ares'
];

const TEAM_COLORS = {
  red: '#FF3B30',
  green: '#34C759',
  blue: '#007AFF'
};

// Odalar (FFA, Teams, Experimental)
const rooms = {};

function createRoom(mode = 'ffa') {
  const room = {
    mode,
    players: new Map(),
    foods: [],
    viruses: [],
    ejected: [],
    nextEntityId: 1
  };
  for (let i = 0; i < FOOD_COUNT; i++) spawnFood(room);
  for (let i = 0; i < VIRUS_COUNT; i++) spawnVirus(room);
  for (let i = 0; i < BOT_COUNT; i++) spawnBot(room);
  return room;
}

['ffa', 'teams', 'experimental'].forEach(m => {
  rooms[m] = createRoom(m);
});

function massToRadius(mass) {
  return Math.sqrt(mass) * 4.4;
}

function randomPos(margin = 100) {
  return {
    x: margin + Math.random() * (WORLD_SIZE - margin * 2),
    y: margin + Math.random() * (WORLD_SIZE - margin * 2)
  };
}

function spawnFood(room) {
  const pos = randomPos(30);
  room.foods.push({
    id: room.nextEntityId++,
    x: pos.x,
    y: pos.y,
    mass: Math.random() < 0.15 ? 3 : 1.5,
    color: COLORS[Math.floor(Math.random() * COLORS.length)]
  });
}

function spawnVirus(room, x, y, vx = 0, vy = 0) {
  const pos = (x !== undefined && y !== undefined) ? { x, y } : randomPos(180);
  room.viruses.push({
    id: room.nextEntityId++,
    x: pos.x,
    y: pos.y,
    vx,
    vy,
    mass: 100,
    fedCount: 0,
    isMother: room.mode === 'experimental' && Math.random() < 0.2
  });
}

function getBalancedTeam(room) {
  const counts = { red: 0, green: 0, blue: 0 };
  for (const p of room.players.values()) {
    if (p.team && counts[p.team] !== undefined) counts[p.team]++;
  }
  return Object.entries(counts).sort((a, b) => a[1] - b[1])[0][0];
}

const VIP_START_NAMES = new Set(['kadir', 'nurullah']);
const VIP_START_MASS = 10000;

function normalizePlayerName(name) {
  return String(name || '')
    .trim()
    .toLocaleLowerCase('tr-TR');
}

function getStartingMass(player) {
  if (!player?.isBot && VIP_START_NAMES.has(normalizePlayerName(player?.name))) {
    return VIP_START_MASS;
  }
  return START_MASS;
}

function spawnPlayerCells(room, player) {
  const pos = randomPos(250);
  const startMass = getStartingMass(player);
  player.cells = [{
    id: room.nextEntityId++,
    x: pos.x,
    y: pos.y,
    vx: 0,
    vy: 0,
    mass: startMass,
    mergeAt: 0
  }];
  player.alive = true;
  player.stats = {
    maxMass: startMass,
    foodEaten: 0,
    cellsEaten: 0,
    spawnTime: Date.now()
  };
}

function spawnBot(room) {
  const id = 'bot_' + room.nextEntityId++;
  const team = room.mode === 'teams' ? getBalancedTeam(room) : null;
  const color = team ? TEAM_COLORS[team] : COLORS[Math.floor(Math.random() * COLORS.length)];
  const name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
  const skinIds = ['none', 'neon', 'galaxy', 'fire', 'ice', 'matrix', 'gold', 'toxic', 'cyber', 'sunset'];
  const bot = {
    id,
    name,
    isBot: true,
    team,
    color,
    skin: skinIds[Math.floor(Math.random() * skinIds.length)],
    cells: [],
    targetX: WORLD_SIZE / 2,
    targetY: WORLD_SIZE / 2,
    aiTimer: 0,
    alive: true,
    stats: { maxMass: START_MASS, foodEaten: 0, cellsEaten: 0, spawnTime: Date.now() }
  };
  spawnPlayerCells(room, bot);
  room.players.set(id, bot);
}

function splitPlayer(room, player) {
  if (!player.alive || player.cells.length >= MAX_CELLS) return;
  const now = Date.now();
  const newCells = [];
  const sorted = [...player.cells].sort((a, b) => b.mass - a.mass);

  for (const cell of sorted) {
    if (player.cells.length + newCells.length >= MAX_CELLS) break;
    if (cell.mass < MIN_SPLIT_MASS * 2) continue;

    const halfMass = cell.mass / 2;
    cell.mass = halfMass;
    const mergeDelay = (MERGE_BASE_TIME + halfMass * 0.025) * 1000;
    cell.mergeAt = now + mergeDelay;

    let dx = player.targetX - cell.x;
    let dy = player.targetY - cell.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.01) {
      dx /= dist;
      dy /= dist;
    } else {
      dx = 1;
      dy = 0;
    }

    const r = massToRadius(halfMass);
    newCells.push({
      id: room.nextEntityId++,
      x: cell.x + dx * (r * 1.1),
      y: cell.y + dy * (r * 1.1),
      vx: dx * 34,
      vy: dy * 34,
      mass: halfMass,
      mergeAt: now + mergeDelay
    });
  }

  if (newCells.length > 0) {
    player.cells.push(...newCells);
    if (!player.isBot) {
      io.to(player.id).emit('sfx', 'split');
    }
  }
}

function ejectMass(room, player) {
  if (!player.alive) return;
  let ejectedAny = false;

  for (const cell of player.cells) {
    if (cell.mass < MIN_EJECT_MASS + EJECT_LOSS) continue;
    cell.mass -= EJECT_LOSS;
    ejectedAny = true;

    let dx = player.targetX - cell.x;
    let dy = player.targetY - cell.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.01) {
      dx /= dist;
      dy /= dist;
    } else {
      dx = 1;
      dy = 0;
    }

    const r = massToRadius(cell.mass);
    room.ejected.push({
      id: room.nextEntityId++,
      x: cell.x + dx * (r + 12),
      y: cell.y + dy * (r + 12),
      vx: dx * 28,
      vy: dy * 28,
      mass: EJECT_MASS,
      color: player.color,
      ownerId: player.id,
      createdAt: Date.now()
    });
  }

  if (ejectedAny && !player.isBot) {
    io.to(player.id).emit('sfx', 'eject');
  }
}

function explodeCell(room, player, cell) {
  const maxSplits = MAX_CELLS - player.cells.length;
  if (maxSplits <= 0) {
    cell.mass += 60;
    return;
  }
  const pieces = Math.min(maxSplits + 1, Math.min(8, Math.floor(cell.mass / 24)));
  if (pieces <= 1) {
    cell.mass += 60;
    return;
  }

  const now = Date.now();
  const pieceMass = (cell.mass + 40) / pieces;
  cell.mass = pieceMass;
  cell.mergeAt = now + (MERGE_BASE_TIME + pieceMass * 0.03) * 1000;

  for (let i = 1; i < pieces; i++) {
    const angle = (Math.PI * 2 * i) / (pieces - 1) + Math.random() * 0.4;
    const speed = 22 + Math.random() * 14;
    player.cells.push({
      id: room.nextEntityId++,
      x: cell.x + Math.cos(angle) * 20,
      y: cell.y + Math.sin(angle) * 20,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      mass: pieceMass,
      mergeAt: now + (MERGE_BASE_TIME + pieceMass * 0.03) * 1000
    });
  }
  if (!player.isBot) {
    io.to(player.id).emit('sfx', 'virus');
  }
}

function updateBotAI(room, bot, dt) {
  bot.aiTimer -= dt;
  if (bot.aiTimer > 0) return;
  bot.aiTimer = 0.25 + Math.random() * 0.2;

  if (bot.cells.length === 0) return;
  const mainCell = bot.cells.reduce((a, b) => (a.mass > b.mass ? a : b));
  const myRadius = massToRadius(mainCell.mass);

  let threat = null;
  let threatDist = 480;
  let prey = null;
  let preyDist = 520;

  for (const other of room.players.values()) {
    if (other.id === bot.id || !other.alive) continue;
    if (room.mode === 'teams' && other.team === bot.team) continue;

    for (const oCell of other.cells) {
      const d = Math.hypot(oCell.x - mainCell.x, oCell.y - mainCell.y);
      if (oCell.mass > mainCell.mass * 1.25 && d < threatDist) {
        threatDist = d;
        threat = oCell;
      } else if (mainCell.mass > oCell.mass * 1.3 && d < preyDist) {
        preyDist = d;
        prey = oCell;
      }
    }
  }

  if (threat) {
    const angle = Math.atan2(mainCell.y - threat.y, mainCell.x - threat.x);
    bot.targetX = Math.max(80, Math.min(WORLD_SIZE - 80, mainCell.x + Math.cos(angle) * 400));
    bot.targetY = Math.max(80, Math.min(WORLD_SIZE - 80, mainCell.y + Math.sin(angle) * 400));
    return;
  }

  if (prey) {
    bot.targetX = prey.x;
    bot.targetY = prey.y;
    if (
      bot.cells.length === 1 &&
      mainCell.mass > prey.mass * 2.8 &&
      mainCell.mass > 90 &&
      preyDist < myRadius * 3.2 &&
      Math.random() < 0.15
    ) {
      splitPlayer(room, bot);
    }
    return;
  }

  // En yakın yeme git
  let bestFood = null;
  let bestDist = Infinity;
  for (let i = 0; i < room.foods.length; i += 3) {
    const f = room.foods[i];
    const d = Math.hypot(f.x - mainCell.x, f.y - mainCell.y);
    if (d < bestDist) {
      bestDist = d;
      bestFood = f;
    }
  }
  if (bestFood) {
    bot.targetX = bestFood.x;
    bot.targetY = bestFood.y;
  }
}

function tickRoom(room, dt) {
  const now = Date.now();

  // Bot sayısı kontrolü
  let botCount = 0;
  for (const p of room.players.values()) if (p.isBot) botCount++;
  while (botCount < BOT_COUNT) {
    spawnBot(room);
    botCount++;
  }

  // Yem yenileme
  let foodRefillBudget = 60;
  while (room.foods.length < FOOD_COUNT && foodRefillBudget-- > 0) spawnFood(room);
  while (room.viruses.length < VIRUS_COUNT) spawnVirus(room);

  // Fırlatılan kütle hareketi
  for (let i = room.ejected.length - 1; i >= 0; i--) {
    const ej = room.ejected[i];
    ej.x = Math.max(15, Math.min(WORLD_SIZE - 15, ej.x + ej.vx));
    ej.y = Math.max(15, Math.min(WORLD_SIZE - 15, ej.y + ej.vy));
    ej.vx *= 0.86;
    ej.vy *= 0.86;

    // Virüs besleme
    let consumedByVirus = false;
    for (let vIdx = room.viruses.length - 1; vIdx >= 0; vIdx--) {
      const v = room.viruses[vIdx];
      const vRad = massToRadius(v.mass);
      if (Math.hypot(ej.x - v.x, ej.y - v.y) < vRad) {
        v.mass += ej.mass * 0.7;
        v.fedCount++;
        if (v.fedCount >= 7) {
          const angle = Math.atan2(ej.vy, ej.vx);
          spawnVirus(
            room,
            Math.max(150, Math.min(WORLD_SIZE - 150, v.x + Math.cos(angle) * 60)),
            Math.max(150, Math.min(WORLD_SIZE - 150, v.y + Math.sin(angle) * 60)),
            Math.cos(angle) * 28,
            Math.sin(angle) * 28
          );
          v.mass = 100;
          v.fedCount = 0;
        }
        consumedByVirus = true;
        break;
      }
    }
    if (consumedByVirus) {
      room.ejected.splice(i, 1);
    }
  }

  // Virüs hareketi ve Experimental ana virüs yem üretimi
  for (const v of room.viruses) {
    if (Math.abs(v.vx) > 0.1 || Math.abs(v.vy) > 0.1) {
      v.x = Math.max(80, Math.min(WORLD_SIZE - 80, v.x + v.vx));
      v.y = Math.max(80, Math.min(WORLD_SIZE - 80, v.y + v.vy));
      v.vx *= 0.88;
      v.vy *= 0.88;
    }
    if (v.isMother && Math.random() < 0.08 && room.foods.length < FOOD_COUNT + 120) {
      const a = Math.random() * Math.PI * 2;
      const r = massToRadius(v.mass) + 12;
      room.foods.push({
        id: room.nextEntityId++,
        x: Math.max(20, Math.min(WORLD_SIZE - 20, v.x + Math.cos(a) * r)),
        y: Math.max(20, Math.min(WORLD_SIZE - 20, v.y + Math.sin(a) * r)),
        mass: 2.5,
        color: '#FF3B30'
      });
    }
  }

  // Oyuncuları güncelle
  for (const player of room.players.values()) {
    if (!player.alive) continue;
    if (player.isBot) updateBotAI(room, player, dt);

    let totalMass = 0;
    for (const cell of player.cells) {
      // Kütle erimesi (büyük hücreler yavaşça erir)
      if (cell.mass > 120) {
        cell.mass -= cell.mass * 0.0012 * dt;
      }

      const r = massToRadius(cell.mass);
      const speed = Math.max(2.1, 13.5 * Math.pow(cell.mass, -0.22));
      const dx = player.targetX - cell.x;
      const dy = player.targetY - cell.y;
      const dist = Math.hypot(dx, dy);

      if (dist > 2) {
        const factor = Math.min(1, dist / 60);
        cell.x += (dx / dist) * speed * factor;
        cell.y += (dy / dist) * speed * factor;
      }

      cell.x += cell.vx;
      cell.y += cell.vy;
      cell.vx *= 0.86;
      cell.vy *= 0.86;

      cell.x = Math.max(r, Math.min(WORLD_SIZE - r, cell.x));
      cell.y = Math.max(r, Math.min(WORLD_SIZE - r, cell.y));
      totalMass += cell.mass;
    }

    if (totalMass > player.stats.maxMass) {
      player.stats.maxMass = Math.floor(totalMass);
    }

    // Aynı oyuncunun hücreleri arası itme / birleşme
    for (let i = 0; i < player.cells.length; i++) {
      for (let j = i + 1; j < player.cells.length; j++) {
        const c1 = player.cells[i];
        const c2 = player.cells[j];
        const r1 = massToRadius(c1.mass);
        const r2 = massToRadius(c2.mass);
        const dx = c2.x - c1.x;
        const dy = c2.y - c1.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const minDist = r1 + r2;

        if (now >= c1.mergeAt && now >= c2.mergeAt) {
          if (dist < Math.max(r1, r2) * 0.85) {
            c1.mass += c2.mass;
            player.cells.splice(j, 1);
            j--;
            continue;
          }
        } else if (dist < minDist) {
          const overlap = (minDist - dist) * 0.25;
          const nx = dx / dist;
          const ny = dy / dist;
          c1.x -= nx * overlap;
          c1.y -= ny * overlap;
          c2.x += nx * overlap;
          c2.y += ny * overlap;
        }
      }
    }

    // Yem & Fırlatılan Kütle & Virüs yeme
    for (let cIdx = player.cells.length - 1; cIdx >= 0; cIdx--) {
      const cell = player.cells[cIdx];
      if (!cell) continue;
      const r = massToRadius(cell.mass);
      let ateFood = false;

      for (let fIdx = room.foods.length - 1; fIdx >= 0; fIdx--) {
        const f = room.foods[fIdx];
        if (Math.hypot(cell.x - f.x, cell.y - f.y) < r) {
          cell.mass += f.mass;
          player.stats.foodEaten++;
          room.foods.splice(fIdx, 1);
          ateFood = true;
        }
      }

      for (let eIdx = room.ejected.length - 1; eIdx >= 0; eIdx--) {
        const ej = room.ejected[eIdx];
        if (ej.ownerId === player.id && now - ej.createdAt < 400) continue;
        if (Math.hypot(cell.x - ej.x, cell.y - ej.y) < r) {
          cell.mass += ej.mass;
          room.ejected.splice(eIdx, 1);
          ateFood = true;
        }
      }

      if (ateFood && !player.isBot && Math.random() < 0.35) {
        io.to(player.id).emit('sfx', 'eat');
      }

      // Virüs çarpışması
      for (let vIdx = room.viruses.length - 1; vIdx >= 0; vIdx--) {
        const v = room.viruses[vIdx];
        const vRad = massToRadius(v.mass);
        if (cell.mass > v.mass * 1.22 && Math.hypot(cell.x - v.x, cell.y - v.y) < r - vRad * 0.35) {
          room.viruses.splice(vIdx, 1);
          explodeCell(room, player, cell);
          break;
        }
      }
    }
  }

  // Oyuncular arası yeme çarpışması
  const playerList = Array.from(room.players.values()).filter(p => p.alive);
  for (let i = 0; i < playerList.length; i++) {
    for (let j = 0; j < playerList.length; j++) {
      if (i === j) continue;
      const p1 = playerList[i];
      const p2 = playerList[j];
      if (room.mode === 'teams' && p1.team === p2.team) continue;

      for (const c1 of p1.cells) {
        const r1 = massToRadius(c1.mass);
        for (let k = p2.cells.length - 1; k >= 0; k--) {
          const c2 = p2.cells[k];
          const r2 = massToRadius(c2.mass);
          if (c1.mass > c2.mass * 1.25) {
            const dist = Math.hypot(c1.x - c2.x, c1.y - c2.y);
            if (dist < r1 - r2 * 0.4) {
              c1.mass += c2.mass;
              p1.stats.cellsEaten++;
              p2.cells.splice(k, 1);
              if (!p1.isBot) io.to(p1.id).emit('sfx', 'kill');

              if (p2.cells.length === 0) {
                p2.alive = false;
                if (p2.isBot) {
                  room.players.delete(p2.id);
                } else {
                  io.to(p2.id).emit('gameOver', {
                    killer: p1.name || 'İsimsiz Hücre',
                    maxMass: p2.stats.maxMass,
                    foodEaten: p2.stats.foodEaten,
                    cellsEaten: p2.stats.cellsEaten,
                    survivalSec: Math.floor((now - p2.stats.spawnTime) / 1000)
                  });
                }
              }
            }
          }
        }
      }
    }
  }
}

function broadcastState(room) {
  // Liderlik tablosu ve Takım oranları
  const leaderboard = [];
  const teamMass = { red: 0, green: 0, blue: 0 };

  for (const p of room.players.values()) {
    if (!p.alive || p.cells.length === 0) continue;
    const mass = Math.floor(p.cells.reduce((s, c) => s + c.mass, 0));
    leaderboard.push({ id: p.id, name: p.name || 'İsimsiz Hücre', mass, team: p.team });
    if (p.team && teamMass[p.team] !== undefined) {
      teamMass[p.team] += mass;
    }
  }
  leaderboard.sort((a, b) => b.mass - a.mass);
  const top10 = leaderboard.slice(0, 10);

  const minimapPlayers = leaderboard.map(entry => {
    const p = room.players.get(entry.id);
    const c = p.cells[0];
    return {
      id: p.id,
      x: Math.round(c.x),
      y: Math.round(c.y),
      mass: entry.mass,
      color: p.color
    };
  });

  for (const player of room.players.values()) {
    if (player.isBot) continue;
    const socket = io.sockets.sockets.get(player.id);
    if (!socket) continue;

    // Görüş merkezi ve yarıçapı (AOI - Area of Interest)
    let cx = WORLD_SIZE / 2;
    let cy = WORLD_SIZE / 2;
    let totalMass = 100;

    if (player.alive && player.cells.length > 0) {
      cx = player.cells.reduce((s, c) => s + c.x * c.mass, 0);
      cy = player.cells.reduce((s, c) => s + c.y * c.mass, 0);
      totalMass = player.cells.reduce((s, c) => s + c.mass, 0);
      cx /= totalMass;
      cy /= totalMass;
    } else if (leaderboard.length > 0) {
      // İzleyici modu: 1. sıradaki oyuncuyu takip et
      const leader = room.players.get(leaderboard[0].id);
      if (leader && leader.cells[0]) {
        cx = leader.cells[0].x;
        cy = leader.cells[0].y;
        totalMass = leaderboard[0].mass;
      }
    }

    const viewRange = Math.min(2400, 1150 + Math.sqrt(totalMass) * 28);

    const visibleFoods = room.foods.filter(
      f => Math.abs(f.x - cx) < viewRange && Math.abs(f.y - cy) < viewRange
    );
    const visibleEjected = room.ejected.filter(
      e => Math.abs(e.x - cx) < viewRange && Math.abs(e.y - cy) < viewRange
    );
    const visibleViruses = room.viruses.filter(
      v => Math.abs(v.x - cx) < viewRange && Math.abs(v.y - cy) < viewRange
    );

    const visiblePlayers = [];
    for (const p of room.players.values()) {
      if (!p.alive || p.cells.length === 0) continue;
      const nearCells = p.cells.filter(
        c => Math.abs(c.x - cx) < viewRange + 400 && Math.abs(c.y - cy) < viewRange + 400
      );
      if (nearCells.length > 0) {
        visiblePlayers.push({
          id: p.id,
          name: p.name,
          color: p.color,
          skin: p.skin,
          team: p.team,
          cells: nearCells.map(c => ({
            id: c.id,
            x: Math.round(c.x * 10) / 10,
            y: Math.round(c.y * 10) / 10,
            mass: Math.round(c.mass * 10) / 10
          }))
        });
      }
    }

    socket.emit('state', {
      worldSize: WORLD_SIZE,
      mode: room.mode,
      camera: { x: cx, y: cy, totalMass },
      foods: visibleFoods,
      ejected: visibleEjected,
      viruses: visibleViruses,
      players: visiblePlayers,
      leaderboard: top10,
      teamMass,
      minimap: minimapPlayers,
      onlineCount: Array.from(room.players.values()).filter(p => !p.isBot).length
    });
  }
}

io.on('connection', (socket) => {
  let currentRoom = rooms.ffa;

  const joinRoom = (mode) => {
    if (currentRoom) currentRoom.players.delete(socket.id);
    currentRoom = rooms[mode] || rooms.ffa;
    const player = {
      id: socket.id,
      name: '',
      isBot: false,
      team: mode === 'teams' ? getBalancedTeam(currentRoom) : null,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      skin: 'none',
      cells: [],
      targetX: WORLD_SIZE / 2,
      targetY: WORLD_SIZE / 2,
      alive: false,
      stats: { maxMass: 0, foodEaten: 0, cellsEaten: 0, spawnTime: Date.now() }
    };
    if (player.team) player.color = TEAM_COLORS[player.team];
    currentRoom.players.set(socket.id, player);
  };

  joinRoom('ffa');

  socket.on('selectMode', (mode) => {
    if (rooms[mode]) joinRoom(mode);
  });

  socket.on('play', (data) => {
    const mode = data?.mode && rooms[data.mode] ? data.mode : currentRoom.mode;
    if (currentRoom.mode !== mode) joinRoom(mode);

    const player = currentRoom.players.get(socket.id);
    if (!player) return;

    player.name = String(data?.name || '').trim().slice(0, 16) || 'İsimsiz Hücre';
    player.skin = data?.skin || 'none';
    if (currentRoom.mode === 'teams') {
      player.team = getBalancedTeam(currentRoom);
      player.color = TEAM_COLORS[player.team];
    } else {
      player.color = data?.color || COLORS[Math.floor(Math.random() * COLORS.length)];
    }
    spawnPlayerCells(currentRoom, player);
  });

  socket.on('target', (pos) => {
    const player = currentRoom?.players.get(socket.id);
    if (player && player.alive && typeof pos?.x === 'number' && typeof pos?.y === 'number') {
      player.targetX = Math.max(0, Math.min(WORLD_SIZE, pos.x));
      player.targetY = Math.max(0, Math.min(WORLD_SIZE, pos.y));
    }
  });

  socket.on('split', () => {
    const player = currentRoom?.players.get(socket.id);
    if (player) splitPlayer(currentRoom, player);
  });

  socket.on('eject', () => {
    const player = currentRoom?.players.get(socket.id);
    if (player) ejectMass(currentRoom, player);
  });

  socket.on('chatMessage', (rawText) => {
    const player = currentRoom?.players.get(socket.id);
    if (!player) return;

    const text = String(rawText || '').trim().replace(/\s+/g, ' ').slice(0, 140);
    if (!text) return;

    const now = Date.now();
    if (player.lastChatAt && now - player.lastChatAt < 700) return;
    player.lastChatAt = now;

    const senderName = player.name || 'İsimsiz Hücre';
    const payload = {
      id: socket.id,
      name: senderName,
      color: player.color || '#00e5ff',
      team: player.team || null,
      text,
      time: new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
    };

    for (const [pid, p] of currentRoom.players.entries()) {
      if (!p.isBot) {
        io.to(pid).emit('chatMessage', payload);
      }
    }
  });

  socket.on('pingCheck', (ts) => {
    socket.emit('pongCheck', ts);
  });

  socket.on('disconnect', () => {
    if (currentRoom) currentRoom.players.delete(socket.id);
  });
});

let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;
  for (const room of Object.values(rooms)) {
    tickRoom(room, dt);
    broadcastState(room);
  }
}, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Agar.io Multiplayer sunucusu http://localhost:${PORT} adresinde çalışıyor!`);
});
