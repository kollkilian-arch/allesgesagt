const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const ROOM_CODE_LENGTH = 5;
const TIMER_OPTIONS = [15, 30, 45, 60];

const QUESTION_PACKS = [
  require("./question-packs/Question Pack 1.json"),
  require("./question-packs/Question Pack 2.json"),
  require("./question-packs/Question Pack 3.json")
];

const QUESTIONS = QUESTION_PACKS.flatMap((pack) =>
  pack.questions.map((question) => ({
    ...question,
    packId: pack.id,
    packName: pack.name
  }))
);

const QUESTION_CATALOG = {
  packs: QUESTION_PACKS.map((pack) => ({
    id: pack.id,
    name: pack.name,
    questionCount: pack.questions.length
  })),
  categories: uniqueSorted(QUESTIONS.map((question) => question.category).filter(Boolean)),
  difficulties: uniqueSorted(QUESTIONS.map((question) => question.difficulty).filter(Boolean)),
  total: QUESTIONS.length
};

const rooms = new Map();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*", // Erlaubt alle Frontends. Kann später auf deine spezifische Domain eingeschränkt werden.
    methods: ["GET", "POST"]
  }
});

app.use(express.static(path.join(__dirname, "public")));

io.on("connection", (socket) => {
  socket.on("createRoom", ({ name, finalWord, pointLimit, mode }, reply) => {
    const room = createRoom({ pointLimit, mode });
    const player = addPlayer(room, socket.id, name, finalWord);
    room.hostId = player.id;
    socket.join(room.code);
    reply?.({ ok: true, code: room.code, playerId: player.id });
    emitRoom(room);
  });

  socket.on("joinRoom", ({ code, name, finalWord }, reply) => {
    const room = rooms.get(normalizeCode(code));
    if (!room) return reply?.({ ok: false, error: "Diesen Raum gibt es nicht." });
    if (room.players.length >= 12) return reply?.({ ok: false, error: "Der Raum ist voll." });
    if (room.phase !== "LOBBY") return reply?.({ ok: false, error: "Das Spiel läuft schon." });

    const player = addPlayer(room, socket.id, name, finalWord);
    socket.join(room.code);
    reply?.({ ok: true, code: room.code, playerId: player.id });
    emitRoom(room);
  });

  socket.on("joinSpectator", ({ code }, reply) => {
    const room = rooms.get(normalizeCode(code));
    if (!room) return reply?.({ ok: false, error: "Diesen Raum gibt es nicht." });

    addSpectator(room, socket.id);
    socket.join(room.code);
    reply?.({ ok: true, code: room.code, spectatorId: socket.id });
    emitRoom(room);
  });

  socket.on("updateSettings", ({ roomCode, pointLimit, mode, timerSeconds, questionPacks, categories, difficulties }) => {
    const room = getRoomForHost(socket.id, roomCode);
    if (!room || room.phase !== "LOBBY") return;
    room.settings.pointLimit = clamp(Number(pointLimit), 3, 30, 10);
    room.settings.mode = mode === "casual" ? "casual" : "score";
    room.settings.timerSeconds = normalizeTimerSeconds(timerSeconds);
    room.settings.questionPacks = sanitizeSelection(questionPacks, QUESTION_CATALOG.packs.map((pack) => pack.id));
    room.settings.categories = sanitizeSelection(categories, QUESTION_CATALOG.categories);
    room.settings.difficulties = sanitizeSelection(difficulties, QUESTION_CATALOG.difficulties);
    emitRoom(room);
  });

  socket.on("startGame", ({ roomCode }) => {
    const room = getRoomForHost(socket.id, roomCode);
    if (!room || room.players.length < 2) return;
    if (getAvailableQuestions(room).length === 0) {
      socket.emit("toast", "Für diese Auswahl gibt es keine Fragen.");
      return;
    }
    room.activeIndex = -1;
    room.usedQuestionIds = [];
    startNextRound(room);
  });

  socket.on("castVote", ({ roomCode, choice }) => {
    const room = rooms.get(normalizeCode(roomCode));
    if (!room || room.phase !== "VOTING") return;
    const player = room.players.find((item) => item.id === socket.id);
    if (!player || !["A", "B"].includes(choice)) return;

    player.ready = true;
    player.choice = choice;
    player.timedOut = false;
    checkReveal(room);
    emitRoom(room);
  });

  socket.on("nextRound", ({ roomCode }) => {
    const room = getRoomForHost(socket.id, roomCode);
    if (!room || room.phase !== "DISCUSSION") return;
    if (getWinners(room).length > 0 && room.settings.mode === "score") {
      room.phase = "END_SCREEN";
      room.winners = getWinners(room);
      emitRoom(room);
      return;
    }
    startNextRound(room);
  });

  socket.on("triggerFinalWord", ({ roomCode, word }) => {
    const room = rooms.get(normalizeCode(roomCode));
    if (!room || ["END_SCREEN", "FINAL_WORD"].includes(room.phase)) return;
    const player = room.players.find((item) => item.id === socket.id);
    if (!player) return;

    const submitted = normalizeText(word);
    if (submitted && submitted === normalizeText(player.finalWord)) {
      clearVotingTimer(room);
      room.phase = "FINAL_WORD";
      room.finalWord = { playerId: player.id, name: player.name, word: player.finalWord };
      emitRoom(room);
    } else {
      socket.emit("toast", "Das war nicht dein Schlusswort.");
    }
  });

  socket.on("disconnect", () => {
    for (const room of rooms.values()) {
      const player = room.players.find((item) => item.id === socket.id);
      const spectator = room.spectators.find((item) => item.id === socket.id);
      if (!player && !spectator) continue;

      if (player) {
        player.connected = false;
        player.ready = true;
        if (room.hostId === socket.id) {
          const nextHost = room.players.find((item) => item.connected);
          room.hostId = nextHost?.id || room.hostId;
        }
        checkReveal(room);
      }

      if (spectator) spectator.connected = false;
      emitRoom(room);
      scheduleRoomCleanup(room.code);
    }
  });
});

function createRoom({ pointLimit, mode }) {
  let code = generateRoomCode();
  while (rooms.has(code)) code = generateRoomCode();

  const room = {
    code,
    hostId: null,
    phase: "LOBBY",
    players: [],
    spectators: [],
    settings: {
      pointLimit: clamp(Number(pointLimit), 3, 30, 10),
      mode: mode === "casual" ? "casual" : "score",
      timerSeconds: 45,
      questionPacks: QUESTION_CATALOG.packs.map((pack) => pack.id),
      categories: [...QUESTION_CATALOG.categories],
      difficulties: [...QUESTION_CATALOG.difficulties]
    },
    activeIndex: -1,
    round: 0,
    usedQuestionIds: [],
    question: null,
    reveal: null,
    timer: null,
    timerHandle: null,
    winners: [],
    finalWord: null
  };
  rooms.set(code, room);
  return room;
}

function addPlayer(room, id, name, finalWord) {
  const player = {
    id,
    name: cleanName(name),
    finalWord: cleanFinalWord(finalWord),
    score: 0,
    ready: false,
    choice: null,
    connected: true,
    timedOut: false,
    correctGuesses: 0,
    guessedCorrectlyBy: 0,
    hotSeatTurns: 0
  };
  room.players.push(player);
  return player;
}

function addSpectator(room, id) {
  const existing = room.spectators.find((spectator) => spectator.id === id);
  if (existing) {
    existing.connected = true;
    return existing;
  }

  const spectator = {
    id,
    connected: true
  };
  room.spectators.push(spectator);
  return spectator;
}

function startNextRound(room) {
  clearVotingTimer(room);
  const connectedPlayers = room.players.filter((player) => player.connected);
  if (connectedPlayers.length < 2) {
    room.phase = "LOBBY";
    emitRoom(room);
    return;
  }

  room.phase = "VOTING";
  room.round += 1;
  room.activeIndex = findNextConnectedIndex(room);
  room.question = drawQuestion(room);
  room.reveal = null;
  room.timer = createTimer(room.settings.timerSeconds);
  room.winners = [];
  room.players.forEach((player) => {
    player.ready = !player.connected;
    player.choice = null;
    player.timedOut = false;
  });
  room.players[room.activeIndex].hotSeatTurns += 1;
  scheduleVotingTimeout(room);
  emitRoom(room);
}

function findNextConnectedIndex(room) {
  for (let offset = 1; offset <= room.players.length; offset += 1) {
    const nextIndex = (room.activeIndex + offset + room.players.length) % room.players.length;
    if (room.players[nextIndex]?.connected) return nextIndex;
  }
  return 0;
}

function drawQuestion(room) {
  const matchingQuestions = getAvailableQuestions(room);
  if (room.usedQuestionIds.length >= matchingQuestions.length) room.usedQuestionIds = [];
  let available = matchingQuestions.filter((question) => !room.usedQuestionIds.includes(question.id));
  if (available.length === 0) {
    room.usedQuestionIds = [];
    available = matchingQuestions;
  }
  const question = available[Math.floor(Math.random() * available.length)];
  room.usedQuestionIds.push(question.id);
  return question;
}

function getAvailableQuestions(room) {
  const packs = new Set(room.settings.questionPacks);
  const categories = new Set(room.settings.categories);
  const difficulties = new Set(room.settings.difficulties);
  return QUESTIONS.filter((question) =>
    packs.has(question.packId) &&
    categories.has(question.category) && difficulties.has(question.difficulty)
  );
}

function checkReveal(room) {
  if (room.phase !== "VOTING") return;
  const activePlayers = room.players.filter((player) => player.connected);
  if (!activePlayers.every((player) => player.ready)) return;
  clearVotingTimer(room);

  const activePlayer = room.players[room.activeIndex];
  const answer = activePlayer.choice;
  const votes = room.players.map((player) => ({
    playerId: player.id,
    name: player.name,
    choice: player.choice,
    timedOut: player.timedOut,
    isActive: player.id === activePlayer.id,
    isCorrect: room.settings.mode === "score" && !player.timedOut && player.id !== activePlayer.id && player.choice === answer
  }));

  if (room.settings.mode === "score") {
    votes.forEach((vote) => {
      if (!vote.isCorrect) return;
      const player = room.players.find((item) => item.id === vote.playerId);
      player.score += 1;
      player.correctGuesses += 1;
      activePlayer.guessedCorrectlyBy += 1;
    });
  }

  room.reveal = {
    activePlayerId: activePlayer.id,
    activePlayerName: activePlayer.name,
    answer,
    votes,
    distribution: getDistribution(votes)
  };
  room.timer = null;
  room.phase = "REVEAL";
  setTimeout(() => {
    const currentRoom = rooms.get(room.code);
    if (!currentRoom || currentRoom.phase !== "REVEAL") return;
    currentRoom.phase = getWinners(currentRoom).length > 0 && currentRoom.settings.mode === "score"
      ? "END_SCREEN"
      : "DISCUSSION";
    currentRoom.winners = getWinners(currentRoom);
    emitRoom(currentRoom);
  }, 2400);
}

function scheduleVotingTimeout(room) {
  if (!room.timer) return;
  const delay = Math.max(0, room.timer.endsAt - Date.now());
  room.timerHandle = setTimeout(() => {
    const currentRoom = rooms.get(room.code);
    if (!currentRoom || currentRoom.phase !== "VOTING") return;
    completeOpenVotes(currentRoom);
    checkReveal(currentRoom);
    emitRoom(currentRoom);
  }, delay);
}

function completeOpenVotes(room) {
  room.players.forEach((player) => {
    if (!player.connected || player.ready) return;
    player.ready = true;
    player.timedOut = true;
    player.choice = Math.random() < 0.5 ? "A" : "B";
  });
}

function clearVotingTimer(room) {
  if (!room?.timerHandle) return;
  clearTimeout(room.timerHandle);
  room.timerHandle = null;
}

function getDistribution(votes) {
  const choices = votes.filter((vote) => vote.choice);
  const countA = choices.filter((vote) => vote.choice === "A").length;
  const countB = choices.filter((vote) => vote.choice === "B").length;
  const total = choices.length || 1;
  return {
    A: Math.round((countA / total) * 100),
    B: Math.round((countB / total) * 100)
  };
}

function getWinners(room) {
  if (room.settings.mode !== "score") return [];
  return room.players
    .filter((player) => player.score >= room.settings.pointLimit)
    .sort((a, b) => b.score - a.score)
    .map(toPublicPlayer);
}

function getRoomForHost(socketId, roomCode) {
  const room = rooms.get(normalizeCode(roomCode));
  if (!room || room.hostId !== socketId) return null;
  return room;
}

function emitRoom(room) {
  io.to(room.code).emit("roomState", serializeRoom(room));
}

function serializeRoom(room) {
  const activePlayer = room.players[room.activeIndex] || null;
  const currentQuestion = room.question
    ? { ...room.question, optionA: room.question.optionA, optionB: room.question.optionB }
    : null;

  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    settings: room.settings,
    questionCatalog: QUESTION_CATALOG,
    availableQuestionCount: getAvailableQuestions(room).length,
    round: room.round,
    activePlayerId: activePlayer?.id || null,
    activePlayerName: activePlayer?.name || null,
    players: room.players.map(toPublicPlayer),
    spectatorCount: room.spectators.filter((spectator) => spectator.connected).length,
    question: currentQuestion,
    reveal: room.reveal,
    timer: room.timer,
    serverNow: Date.now(),
    winners: room.winners,
    finalWord: room.finalWord,
    stats: getStats(room)
  };
}

function toPublicPlayer(player) {
  return {
    id: player.id,
    name: player.name,
    score: player.score,
    ready: player.ready,
    connected: player.connected,
    correctGuesses: player.correctGuesses,
    guessedCorrectlyBy: player.guessedCorrectlyBy,
    hotSeatTurns: player.hotSeatTurns
  };
}

function getStats(room) {
  const candidates = room.players.filter((player) => player.hotSeatTurns > 0);
  const predictable = [...candidates].sort((a, b) => b.guessedCorrectlyBy - a.guessedCorrectlyBy)[0];
  const unpredictable = [...candidates].sort((a, b) => a.guessedCorrectlyBy - b.guessedCorrectlyBy)[0];
  return {
    predictable: predictable ? toPublicPlayer(predictable) : null,
    unpredictable: unpredictable ? toPublicPlayer(unpredictable) : null
  };
}

function scheduleRoomCleanup(code) {
  setTimeout(() => {
    const room = rooms.get(code);
    if (!room) return;
    if (room.players.some((player) => player.connected)) return;
    if (room.spectators.some((spectator) => spectator.connected)) return;
    rooms.delete(code);
  }, 20 * 60 * 1000);
}

function generateRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: ROOM_CODE_LENGTH }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

function normalizeCode(code) {
  return String(code || "").trim().toUpperCase();
}

function cleanName(name) {
  const trimmed = String(name || "").trim().slice(0, 24);
  return trimmed || "Gast";
}

function cleanFinalWord(word) {
  const trimmed = String(word || "").trim().slice(0, 32);
  return trimmed || "Schluss";
}

function normalizeText(text) {
  return String(text || "").trim().toLowerCase();
}

function createTimer(timerSeconds) {
  if (!timerSeconds) return null;
  const startedAt = Date.now();
  return {
    durationSeconds: timerSeconds,
    startedAt,
    endsAt: startedAt + timerSeconds * 1000
  };
}

function normalizeTimerSeconds(value) {
  if (value === "none" || value === null || value === undefined || value === "") return null;
  const seconds = Number(value);
  return TIMER_OPTIONS.includes(seconds) ? seconds : 45;
}

function sanitizeSelection(selection, allowedValues) {
  if (selection === undefined) return [...allowedValues];
  const selected = Array.isArray(selection) ? selection : selection ? [selection] : [];
  const allowed = new Set(allowedValues);
  return selected.filter((value) => allowed.has(value));
}

function uniqueSorted(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b, "de"));
}

function clamp(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

server.listen(PORT, HOST, () => {
  console.log(`Alles gesagt? läuft auf http://${HOST}:${PORT}`);
});
