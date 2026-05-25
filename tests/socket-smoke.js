const { io } = require("socket.io-client");

const APP_URL = process.env.APP_URL || "http://127.0.0.1:3001";

async function main() {
  const host = await createClient();
  const guest = await createClient();
  const spectator = await createClient();

  const created = await emit(host, "createRoom", {
    name: "Host",
    finalWord: "Banane",
    pointLimit: 3,
    mode: "score"
  });

  assert(created.ok, "host can create room");
  const code = created.code;

  const joined = await emit(guest, "joinRoom", {
    code,
    name: "Gast",
    finalWord: "Keks"
  });
  assert(joined.ok, "guest can join room");

  const watching = await emit(spectator, "joinSpectator", { code });
  assert(watching.ok, "spectator can join room");

  await waitForState(host, (state) => state.players.length === 2 && state.spectatorCount === 1 && state.phase === "LOBBY");
  send(host, "startGame", { roomCode: code });

  const voting = await waitForState(host, (state) => state.phase === "VOTING");
  assert(voting.activePlayerId, "round has active player");
  const spectatorVoting = await waitForState(spectator, (state) => state.phase === "VOTING" && state.players.length === 2);
  assert(spectatorVoting.spectatorCount === 1, "spectator receives room state without becoming a player");

  send(host, "castVote", { roomCode: code, choice: "A" });
  send(guest, "castVote", { roomCode: code, choice: "A" });
  send(spectator, "castVote", { roomCode: code, choice: "B" });

  const reveal = await waitForState(host, (state) => state.phase === "REVEAL" && state.reveal);
  assert(reveal.reveal.answer === "A", "reveal contains active answer");
  assert(reveal.reveal.votes.length === 2, "spectator vote is ignored");

  const discussion = await waitForState(host, (state) => state.phase === "DISCUSSION");
  const guestScore = discussion.players.find((player) => player.name === "Gast").score;
  assert(guestScore === 1, "correct guess scores one point");

  send(guest, "triggerFinalWord", { roomCode: code, word: "Keks" });
  const finalWord = await waitForState(host, (state) => state.phase === "FINAL_WORD");
  assert(finalWord.finalWord.name === "Gast", "final word ends the game");

  host.close();
  guest.close();
  spectator.close();
  console.log("socket smoke passed");
}

function createClient() {
  const client = io(APP_URL, {
    transports: ["websocket"],
    reconnection: false,
    timeout: 5000
  });
  client.latestState = null;
  client.on("roomState", (state) => {
    client.latestState = state;
  });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out connecting to app")), 8000);
    client.once("connect", () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once("connect_error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function emit(client, event, payload) {
  return new Promise((resolve, reject) => {
    client.timeout(5000).emit(event, payload, (error, response) => {
      if (error) reject(error);
      else resolve(response || {});
    });
  });
}

function send(client, event, payload) {
  client.emit(event, payload);
}

function waitForState(client, predicate) {
  if (client.latestState && predicate(client.latestState)) {
    return Promise.resolve(client.latestState);
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off("roomState", onState);
      reject(new Error("Timed out waiting for room state"));
    }, 8000);

    function onState(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      client.off("roomState", onState);
      resolve(state);
    }

    client.on("roomState", onState);
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
