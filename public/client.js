const socket = io();

const app = document.querySelector("#app");
const toast = document.querySelector("#toast");
const urlParams = new URLSearchParams(location.search);
const requestedRoom = urlParams.get("room") || "";
const requestedView = urlParams.get("view") || "";

const local = {
  roomCode: sessionStorage.getItem("roomCode") || "",
  playerId: sessionStorage.getItem("playerId") || "",
  name: sessionStorage.getItem("name") || "",
  finalWord: sessionStorage.getItem("finalWord") || "",
  joinCode: requestedRoom,
  joinMode: Boolean(requestedRoom),
  spectatorMode: requestedView === "spectator" || urlParams.get("spectator") === "1",
  isSpectator: false,
  spectatorJoining: false,
  spectatorAutoTried: false,
  finalWordOpen: false
};

let state = null;
let timerTick = null;

socket.on("roomState", (nextState) => {
  state = nextState;
  local.roomCode = state.code;
  sessionStorage.setItem("roomCode", state.code);
  render();
});

socket.on("toast", showToast);

function render() {
  app.innerHTML = shell(renderMain(), state);
  bindGlobalActions();
  bindScreenActions();
  requestAnimationFrame(fitChoiceText);
  startTimerTicker();
  attemptSpectatorAutoJoin();
}

function shell(content, roomState) {
  const room = roomState?.code ? `<span class="room-pill">Raum ${escapeHtml(roomState.code)}</span>` : "";
  const phase = roomState?.phase ? `<span class="phase-pill">${phaseLabel(roomState.phase)}</span>` : "";
  const audience = local.isSpectator ? `<span class="audience-pill">Zuschauer</span>` : "";
  const finalWordButton = roomState && !local.isSpectator && !["LOBBY", "END_SCREEN", "FINAL_WORD"].includes(roomState.phase)
    ? renderFinalWordPanel()
    : "";

  return `
    <div class="app-shell">
      <header class="topbar">
        <div class="brand">
          <span class="brand-mark">Alles gesagt?</span>
          <small>Das A-oder-B-Kartenspiel</small>
        </div>
        <div class="row">${room}${audience}${phase}</div>
      </header>
      <main class="main">${content}</main>
      ${finalWordButton}
    </div>
  `;
}

function renderMain() {
  if (!state) return renderLanding();
  if (local.isSpectator) return renderSpectatorMain();
  if (state.phase === "LOBBY") return renderLobby();
  if (state.phase === "FINAL_WORD") return renderFinalWordEnd();
  if (state.phase === "END_SCREEN") return renderEndScreen();
  return renderGame();
}

function renderLanding() {
  if (local.spectatorMode) return renderSpectatorLanding();
  const mode = local.joinMode ? "join" : "create";
  return `
    <section class="landing">
      <div class="intro">
        <p class="kicker">DIE ZEIT inspiriert, für den Wohnzimmertisch digitalisiert</p>
        <h1>A oder B?</h1>
        <p class="intro-copy">
          Eine Runde Einschätzen: Eine Person sitzt im Hot Seat, alle anderen tippen heimlich,
          wie sie sich entscheidet. Danach wird nicht nur gezählt, sondern gestritten, gelacht und nachgefragt.
        </p>
      </div>
      <div class="panel">
        <div class="tabs">
          <button class="tab ${mode === "create" ? "active" : ""}" data-tab="create">Raum erstellen</button>
          <button class="tab ${mode === "join" ? "active" : ""}" data-tab="join">Beitreten</button>
        </div>
        ${mode === "create" ? renderCreateForm() : renderJoinForm()}
      </div>
    </section>
    <section class="rules">
      <h2 class="rules-heading">Spielregeln</h2>
      <div class="rules-grid">
        <div class="rule-card">
          <span class="rule-number">1</span>
          <div>
            <strong>Hot Seat</strong>
            <p>Reihum sitzt eine Person im Hot Seat und beantwortet eine Frage – geheim zwischen A und B.</p>
          </div>
        </div>
        <div class="rule-card">
          <span class="rule-number">2</span>
          <div>
            <strong>Tippen</strong>
            <p>Alle anderen tippen gleichzeitig und ebenfalls geheim, welche Antwort die Hot-Seat-Person wählen wird.</p>
          </div>
        </div>
        <div class="rule-card">
          <span class="rule-number">3</span>
          <div>
            <strong>Auflösung &amp; Diskussion</strong>
            <p>Die Antworten werden aufgedeckt. Wer richtig getippt hat, bekommt einen Punkt – und dann wird diskutiert.</p>
          </div>
        </div>
        <div class="rule-card">
          <span class="rule-number">4</span>
          <div>
            <strong>Schlusswort</strong>
            <p>Jede Person legt vor dem Spiel ein persönliches Schlusswort fest. Wer es ausspricht, beendet das Spiel sofort.</p>
          </div>
        </div>
        <div class="rule-card">
          <span class="rule-number">5</span>
          <div>
            <strong>Spielende</strong>
            <p>Das Spiel endet, sobald jemand das Punktelimit erreicht – oder ein Schlusswort fällt.</p>
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderSpectatorLanding() {
  return `
    <section class="landing">
      <div class="intro">
        <p class="kicker">Zuschauer-Screen</p>
        <h1>Shared Screen</h1>
        <p class="intro-copy">
          Für Laptop, Fernseher oder Beamer: Dieser Screen zeigt Raum, Timer, Antwortoptionen und Auflösung,
          spielt aber selbst nicht mit.
        </p>
      </div>
      <div class="panel">
        ${local.spectatorJoining ? `
          <div class="waiting"><strong>Zuschauer-Screen wird verbunden.</strong></div>
        ` : renderSpectatorJoinForm()}
      </div>
    </section>
  `;
}

function renderSpectatorJoinForm() {
  return `
    <form class="form" id="spectatorForm">
      <div class="field">
        <label for="spectatorRoomCode">Raumcode</label>
        <input class="input" id="spectatorRoomCode" name="roomCode" maxlength="6" value="${escapeAttr(local.joinCode)}" autocomplete="off" />
      </div>
      <button class="primary" type="submit">Als Zuschauer beitreten</button>
    </form>
  `;
}

function renderCreateForm() {
  return `
    <form class="form" id="createForm">
      ${playerFields()}
      <div class="field">
        <label for="pointLimit">Punktelimit</label>
        <input class="input" id="pointLimit" name="pointLimit" type="number" min="3" max="30" value="10" />
      </div>
      <div class="field">
        <label for="mode">Modus</label>
        <select class="select" id="mode" name="mode">
          <option value="score">Einschätzen mit Punkten</option>
          <option value="casual">Casual ohne Punkte</option>
        </select>
      </div>
      <button class="primary" type="submit">Raum erstellen</button>
    </form>
  `;
}

function renderJoinForm() {
  return `
    <form class="form" id="joinForm">
      <div class="field">
        <label for="roomCode">Raumcode</label>
        <input class="input" id="roomCode" name="roomCode" maxlength="6" value="${escapeAttr(local.joinCode)}" autocomplete="off" />
      </div>
      ${playerFields()}
      <button class="primary" type="submit">Beitreten</button>
    </form>
  `;
}

function playerFields() {
  return `
    <div class="field">
      <label for="name">Anzeigename</label>
      <input class="input" id="name" name="name" maxlength="24" value="${escapeAttr(local.name)}" autocomplete="name" required />
    </div>
    <div class="field">
      <label for="finalWord">Dein Schlusswort</label>
      <input class="input" id="finalWord" name="finalWord" maxlength="32" value="${escapeAttr(local.finalWord)}" autocomplete="off" required />
    </div>
  `;
}

function renderLobby() {
  const isHost = state.hostId === socket.id;
  const shareUrl = `${location.origin}${location.pathname}?room=${state.code}`;
  const spectatorUrl = `${location.origin}${location.pathname}?room=${state.code}&view=spectator`;
  return `
    <section class="lobby-grid">
      <div>
        <p class="kicker">Lobby</p>
        <h2>Raum ${escapeHtml(state.code)}</h2>
        <p class="intro-copy">Teilt den Code oder die direkte URL. Jede Person legt ihr eigenes Schlusswort fest, bevor es losgeht.</p>
        <div class="row">
          <button class="secondary" data-copy="${escapeAttr(shareUrl)}">Spieler-Link kopieren</button>
          <button class="secondary" data-copy="${escapeAttr(spectatorUrl)}">Zuschauer-Link kopieren</button>
          ${isHost ? `<button class="primary" id="startGame" ${state.players.length < 2 || state.availableQuestionCount < 1 ? "disabled" : ""}>Spiel starten</button>` : ""}
        </div>
      </div>
      <div class="panel">
        ${isHost ? renderSettings() : `<p class="subtle">Warten auf Host. Punktelimit: ${state.settings.pointLimit}. Auswahlzeit: ${timerLabel(state.settings.timerSeconds)}. Fragen verfügbar: ${state.availableQuestionCount}</p>`}
        <hr />
        <div class="players-title">Spielerinnen und Spieler</div>
        <div class="lobby-list">${state.players.map(renderPlayerRow).join("")}</div>
        ${state.spectatorCount ? `<p class="subtle spectator-count">${state.spectatorCount} Zuschauer-Screen${state.spectatorCount === 1 ? "" : "s"} verbunden.</p>` : ""}
      </div>
    </section>
  `;
}

function renderSettings() {
  return `
    <form class="form" id="settingsForm">
      <div class="settings-summary">
        <strong>${state.availableQuestionCount}</strong>
        <span>Fragen verfügbar</span>
      </div>
      ${renderPackGroup(state.questionCatalog.packs, state.settings.questionPacks)}
      <div class="field">
        <label for="pointLimit">Punktelimit</label>
        <input class="input" id="pointLimit" name="pointLimit" type="number" min="3" max="30" value="${state.settings.pointLimit}" />
      </div>
      <div class="field">
        <label for="mode">Modus</label>
        <select class="select" id="mode" name="mode">
          <option value="score" ${state.settings.mode === "score" ? "selected" : ""}>Einschätzen mit Punkten</option>
          <option value="casual" ${state.settings.mode === "casual" ? "selected" : ""}>Casual ohne Punkte</option>
        </select>
      </div>
      <div class="field">
        <label for="timerSeconds">Timer für Auswahl</label>
        <select class="select" id="timerSeconds" name="timerSeconds">
          <option value="15" ${state.settings.timerSeconds === 15 ? "selected" : ""}>15 Sekunden</option>
          <option value="30" ${state.settings.timerSeconds === 30 ? "selected" : ""}>30 Sekunden</option>
          <option value="45" ${state.settings.timerSeconds === 45 ? "selected" : ""}>45 Sekunden</option>
          <option value="60" ${state.settings.timerSeconds === 60 ? "selected" : ""}>1 Minute</option>
          <option value="none" ${state.settings.timerSeconds === null ? "selected" : ""}>Kein Timer</option>
        </select>
      </div>
      ${renderCheckboxGroup("Kategorien", "categories", state.questionCatalog.categories, state.settings.categories)}
      ${renderCheckboxGroup("Schwierigkeit", "difficulties", state.questionCatalog.difficulties, state.settings.difficulties)}
    </form>
  `;
}

function renderCheckboxGroup(label, name, options, selected) {
  const selectedSet = new Set(selected || []);
  return `
    <fieldset class="choice-group">
      <legend>${escapeHtml(label)}</legend>
      <div class="filter-grid">
        ${options.map((option) => `
          <label class="filter-pill">
            <input type="checkbox" name="${escapeAttr(name)}" value="${escapeAttr(option)}" ${selectedSet.has(option) ? "checked" : ""} />
            <span>${escapeHtml(option)}</span>
          </label>
        `).join("")}
      </div>
    </fieldset>
  `;
}

function renderPackGroup(packs, selected) {
  const selectedSet = new Set(selected || []);
  return `
    <fieldset class="choice-group">
      <legend>Question Packs</legend>
      <div class="filter-grid pack-grid">
        ${packs.map((pack) => `
          <label class="filter-pill pack-pill">
            <input type="checkbox" name="questionPacks" value="${escapeAttr(pack.id)}" ${selectedSet.has(pack.id) ? "checked" : ""} />
            <span>
              <strong>${escapeHtml(pack.name)}</strong>
              <small>${pack.questionCount} Fragen</small>
            </span>
          </label>
        `).join("")}
      </div>
    </fieldset>
  `;
}

function renderPlayerRow(player) {
  const host = state.hostId === player.id ? `<span class="badge">Host</span>` : "";
  const offline = player.connected ? "" : `<span class="subtle">offline</span>`;
  return `
    <div class="player-row">
      <span class="name">${escapeHtml(player.name)}</span>
      <span class="row">${host}${offline}</span>
    </div>
  `;
}

function renderSpectatorMain() {
  if (state.phase === "LOBBY") return renderSpectatorLobby();
  if (state.phase === "FINAL_WORD") return renderFinalWordEnd();
  if (state.phase === "END_SCREEN") return renderEndScreen();
  return renderSpectatorGame();
}

function renderSpectatorLobby() {
  return `
    <section class="lobby-grid spectator-lobby">
      <div>
        <p class="kicker">Zuschauer-Screen</p>
        <h2>Raum ${escapeHtml(state.code)}</h2>
        <p class="intro-copy">Dieser Screen ist verbunden und wartet auf den Start. Spielt auf euren Handys weiter, hier erscheint gleich die gemeinsame Ansicht.</p>
      </div>
      <div class="panel">
        <div class="players-title">Spielerinnen und Spieler</div>
        <div class="lobby-list">${state.players.map(renderPlayerRow).join("")}</div>
        <hr />
        <div class="spectator-status">
          <span>Auswahlzeit</span>
          <strong>${timerLabel(state.settings.timerSeconds)}</strong>
          <span>Fragen verfügbar</span>
          <strong>${state.availableQuestionCount}</strong>
        </div>
      </div>
    </section>
  `;
}

function renderSpectatorGame() {
  const textFit = getQuestionTextFit(state.question);
  return `
    <section class="game-layout spectator-screen">
      <div class="question-panel">
        <div class="meta-line">
          <span>Runde ${state.round}</span>
          <span>${escapeHtml(questionMeta(state.question))}</span>
        </div>
        <div class="round-context">
          <p class="kicker">${state.settings.mode === "casual" ? "Alle entscheiden" : `${escapeHtml(state.activePlayerName)} ist im Hot Seat`}</p>
        </div>
        ${renderRoundTimer()}
        ${renderSpectatorPhaseArea(textFit)}
      </div>
      <aside class="panel compact">
        <div class="score-title">${state.settings.mode === "score" ? "Punktestand" : "Runde"}</div>
        <div class="scoreboard">${state.players.map(renderScoreRow).join("")}</div>
      </aside>
    </section>
  `;
}

function renderSpectatorPhaseArea(textFit) {
  if (state.phase === "VOTING") {
    const connectedPlayers = state.players.filter((player) => player.connected);
    const readyCount = connectedPlayers.filter((player) => player.ready).length;
    return `
      <div>
        <div class="choice-stack">
          <div class="choice-button spectator-option a">
            <span class="choice-letter">A</span>
            <span class="choice-text" data-fit-text style="--choice-font: ${textFit.optionAFont}rem; --choice-line: ${textFit.optionALine};">${escapeHtml(state.question.optionA)}</span>
          </div>
          <div class="choice-button spectator-option b">
            <span class="choice-letter">B</span>
            <span class="choice-text" data-fit-text style="--choice-font: ${textFit.optionBFont}rem; --choice-line: ${textFit.optionBLine};">${escapeHtml(state.question.optionB)}</span>
          </div>
        </div>
        <div class="spectator-status">
          <span>Abgegeben</span>
          <strong>${readyCount}/${connectedPlayers.length}</strong>
          <span>Offen</span>
          <strong>${escapeHtml(pendingNamesForAudience())}</strong>
        </div>
      </div>
    `;
  }

  if (state.phase === "REVEAL") return renderReveal(true);

  return `
    ${renderReveal(false)}
    <div class="spectator-note">Diskussion läuft. Die nächste Runde startet der Host auf dem Handy.</div>
  `;
}

function renderGame() {
  const me = state.players.find((player) => player.id === socket.id);
  const isHost = state.hostId === socket.id;
  const isActive = state.activePlayerId === socket.id;
  const hasVoted = Boolean(me?.ready);
  const textFit = getQuestionTextFit(state.question);
  const title = state.settings.mode === "casual"
    ? "Alle entscheiden für sich"
    : isActive ? "Du bist im Hot Seat" : `${state.activePlayerName} ist im Hot Seat`;

  return `
    <section class="game-layout">
      <div class="question-panel">
        <div class="meta-line">
          <span>Runde ${state.round}</span>
          <span>${escapeHtml(questionMeta(state.question))}</span>
        </div>
        <div class="round-context">
          <p class="kicker">${escapeHtml(title)}</p>
        </div>
        ${renderRoundTimer()}
        ${renderPhaseArea({ hasVoted, isActive, isHost, textFit })}
      </div>
      <aside class="panel compact">
        <div class="score-title">${state.settings.mode === "score" ? "Punktestand" : "Runde"}</div>
        <div class="scoreboard">${state.players.map(renderScoreRow).join("")}</div>
      </aside>
    </section>
  `;
}

function renderPhaseArea({ hasVoted, isActive, isHost, textFit }) {
  if (state.phase === "VOTING") {
    if (hasVoted) {
      return `<div class="waiting"><strong>Auswahl gespeichert.</strong><p class="subtle">Warten auf ${pendingNames()}.</p></div>`;
    }
    const prompt = state.settings.mode === "casual"
      ? "Wähle geheim deine eigene Antwort."
      : isActive ? "Wähle geheim deine Antwort." : `Tippe, was ${state.activePlayerName} wählen wird.`;
    return `
      <div>
        <p class="subtle">${escapeHtml(prompt)}</p>
        <div class="choice-stack">
          <button class="choice-button a" data-vote="A">
            <span class="choice-letter">A</span>
            <span class="choice-text" data-fit-text style="--choice-font: ${textFit.optionAFont}rem; --choice-line: ${textFit.optionALine};">${escapeHtml(state.question.optionA)}</span>
          </button>
          <button class="choice-button b" data-vote="B">
            <span class="choice-letter">B</span>
            <span class="choice-text" data-fit-text style="--choice-font: ${textFit.optionBFont}rem; --choice-line: ${textFit.optionBLine};">${escapeHtml(state.question.optionB)}</span>
          </button>
        </div>
      </div>
    `;
  }

  if (state.phase === "REVEAL") {
    return renderReveal(true, isHost);
  }

  return `
    ${renderReveal(false, isHost)}
    <div class="row">
      ${isHost ? `<button class="primary" id="nextRound">Nächste Runde</button>` : `<span class="subtle">Der Host startet die nächste Runde.</span>`}
    </div>
  `;
}

function renderReveal(isDramatic) {
  const reveal = state.reveal;
  if (!reveal) return `<div class="waiting">Auflösung wird vorbereitet.</div>`;
  if (state.settings.mode === "casual") {
    return `
      <div class="reveal-stage">
        <div class="answer-card">
          <strong>So hat die Gruppe gewählt</strong>
          <span>A ${reveal.distribution.A}% / B ${reveal.distribution.B}%</span>
        </div>
        ${isDramatic ? "" : renderVoteList(reveal)}
        ${renderDistribution(reveal.distribution)}
      </div>
    `;
  }
  const answerText = reveal.answer === "A" ? state.question.optionA : state.question.optionB;
  const otherChoice = reveal.answer === "A" ? "B" : "A";
  const otherText = otherChoice === "A" ? state.question.optionA : state.question.optionB;
  return `
    <div class="reveal-stage">
      <div class="reveal-options">
        <div class="answer-card selected">
          <strong>${escapeHtml(reveal.activePlayerName)} hat gewählt</strong>
          <span>${reveal.answer}: ${escapeHtml(answerText)}</span>
        </div>
        <div class="answer-card unselected">
          <strong>Nicht gewählt</strong>
          <span>${otherChoice}: ${escapeHtml(otherText)}</span>
        </div>
      </div>
      ${isDramatic ? "" : renderVoteList(reveal)}
      ${state.settings.mode === "casual" ? renderDistribution(reveal.distribution) : ""}
    </div>
  `;
}

function renderVoteList(reveal) {
  const rows = reveal.votes
    .filter((vote) => state.settings.mode === "casual" || !vote.isActive)
    .filter((vote) => state.players.some((player) => player.id === vote.playerId && player.connected))
    .map((vote) => {
      const className = state.settings.mode === "casual" ? "" : vote.isCorrect ? "correct" : "wrong";
      return `
        <div class="vote-row ${className}">
          <span class="name">${escapeHtml(vote.name)}</span>
          <span class="row">
            ${vote.timedOut ? `<span class="badge">Zeit</span>` : ""}
            <span class="badge ${vote.choice === "A" ? "red" : "blue"}">${escapeHtml(vote.choice || "-")}</span>
          </span>
        </div>
      `;
    })
    .join("");
  return `<div class="vote-list">${rows}</div>`;
}

function renderDistribution(distribution) {
  return `
    <div class="panel compact distribution">
      <div class="bar"><span>A</span><div class="bar-track"><div class="bar-fill" style="width:${distribution.A}%"></div></div><span>${distribution.A}%</span></div>
      <div class="bar"><span>B</span><div class="bar-track"><div class="bar-fill" style="width:${distribution.B}%"></div></div><span>${distribution.B}%</span></div>
    </div>
  `;
}

function renderScoreRow(player) {
  const active = player.id === state.activePlayerId ? `<span class="badge">Hot</span>` : "";
  const ready = state.phase === "VOTING" && player.ready ? `<span class="badge">OK</span>` : "";
  return `
    <div class="player-row">
      <span>
        <span class="name">${escapeHtml(player.name)}</span>
        ${player.connected ? "" : `<span class="subtle">offline</span>`}
      </span>
      <span class="row">
        ${active}${ready}
        ${state.settings.mode === "score" ? `<span class="badge">${player.score}</span>` : ""}
      </span>
    </div>
  `;
}

function renderEndScreen() {
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  return `
    <section class="end-grid">
      <div>
        <p class="kicker">Game Over</p>
        <h2>${state.winners.length > 1 ? "Geteilte Spitze" : `${escapeHtml(sorted[0]?.name || "Niemand")} gewinnt`}</h2>
        <p class="intro-copy">Das Punktelimit von ${state.settings.pointLimit} ist erreicht. Jetzt kommt der Teil, in dem alle behaupten, es sei ihnen nie ums Gewinnen gegangen.</p>
      </div>
      <div class="panel">
        <div class="podium">${sorted.map((player, index) => renderPodiumRow(player, index)).join("")}</div>
        ${renderStats()}
      </div>
    </section>
  `;
}

function renderPodiumRow(player, index) {
  return `
    <div class="podium-row">
      <strong>${index + 1}</strong>
      <span class="name">${escapeHtml(player.name)}</span>
      <span class="badge">${player.score}</span>
    </div>
  `;
}

function renderStats() {
  const predictable = state.stats?.predictable;
  const unpredictable = state.stats?.unpredictable;
  if (!predictable && !unpredictable) return "";
  return `
    <hr />
    <div class="stat-row"><span>Der Berechenbarste</span><strong>${escapeHtml(predictable?.name || "-")}</strong></div>
    <div class="stat-row"><span>Der Unberechenbarste</span><strong>${escapeHtml(unpredictable?.name || "-")}</strong></div>
  `;
}

function renderFinalWordEnd() {
  return `
    <section class="landing">
      <div class="intro">
        <p class="kicker">Schlusswort</p>
        <h1>Alles gesagt!</h1>
        <p class="intro-copy">
          ${escapeHtml(state.finalWord?.name || "Jemand")} hat "${escapeHtml(state.finalWord?.word || "")}" gesagt.
          Das Spiel endet sofort. Keine Debatte. Keine Berufung. Sehr schön.
        </p>
      </div>
      <div class="panel">
        <div class="players-title">Endstand</div>
        <div class="scoreboard">${state.players.map(renderScoreRow).join("")}</div>
      </div>
    </section>
  `;
}

function renderFinalWordPanel() {
  if (!local.finalWordOpen) {
    return `<div class="final-word collapsed"><button class="round-button" id="toggleFinalWord" title="Schlusswort">!</button></div>`;
  }
  return `
    <form class="final-word" id="finalWordForm">
      <div class="row">
        <strong>Schlusswort</strong>
        <button class="ghost" type="button" id="toggleFinalWord">Schließen</button>
      </div>
      <input class="input" name="word" autocomplete="off" placeholder="Wort eingeben" />
      <button class="danger" type="submit">Alles gesagt!</button>
    </form>
  `;
}

function bindGlobalActions() {
  document.querySelectorAll("[data-copy]").forEach((button) => {
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(button.dataset.copy);
      showToast("Link kopiert.");
    });
  });

  document.querySelector("#toggleFinalWord")?.addEventListener("click", () => {
    local.finalWordOpen = !local.finalWordOpen;
    render();
  });

  document.querySelector("#finalWordForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const word = new FormData(event.currentTarget).get("word");
    socket.emit("triggerFinalWord", { roomCode: state.code, word });
  });
}

function bindScreenActions() {
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      local.joinMode = button.dataset.tab === "join";
      render();
    });
  });

  document.querySelector("#createForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    rememberPlayer(data);
    socket.emit("createRoom", data, handleJoinReply);
  });

  document.querySelector("#joinForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    rememberPlayer(data);
    socket.emit("joinRoom", { ...data, code: data.roomCode }, handleJoinReply);
  });

  document.querySelector("#spectatorForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    joinAsSpectator(data.roomCode);
  });

  document.querySelector("#settingsForm")?.addEventListener("change", (event) => {
    const formData = new FormData(event.currentTarget);
    const data = Object.fromEntries(formData);
    data.questionPacks = formData.getAll("questionPacks");
    data.categories = formData.getAll("categories");
    data.difficulties = formData.getAll("difficulties");
    socket.emit("updateSettings", { roomCode: state.code, ...data });
  });

  document.querySelector("#startGame")?.addEventListener("click", () => {
    socket.emit("startGame", { roomCode: state.code });
  });

  document.querySelectorAll("[data-vote]").forEach((button) => {
    button.addEventListener("click", () => {
      socket.emit("castVote", { roomCode: state.code, choice: button.dataset.vote });
    });
  });

  document.querySelector("#nextRound")?.addEventListener("click", () => {
    socket.emit("nextRound", { roomCode: state.code });
  });
}

function handleJoinReply(reply) {
  if (!reply?.ok) {
    showToast(reply?.error || "Das hat nicht geklappt.");
    return;
  }
  local.isSpectator = false;
  local.roomCode = reply.code;
  local.playerId = reply.playerId;
  sessionStorage.setItem("roomCode", reply.code);
  sessionStorage.setItem("playerId", reply.playerId);
  sessionStorage.setItem("role", "player");
  history.replaceState(null, "", `?room=${reply.code}`);
}

function joinAsSpectator(roomCode) {
  const code = String(roomCode || local.joinCode || "").trim().toUpperCase();
  if (!code) {
    showToast("Bitte gib einen Raumcode ein.");
    return;
  }

  local.joinCode = code;
  local.spectatorMode = true;
  local.spectatorJoining = true;
  socket.emit("joinSpectator", { code }, handleSpectatorReply);
  render();
}

function handleSpectatorReply(reply) {
  local.spectatorJoining = false;
  if (!reply?.ok) {
    local.spectatorAutoTried = true;
    showToast(reply?.error || "Zuschauer-Screen konnte nicht verbunden werden.");
    render();
    return;
  }

  local.isSpectator = true;
  local.spectatorMode = true;
  local.roomCode = reply.code;
  sessionStorage.setItem("roomCode", reply.code);
  sessionStorage.setItem("role", "spectator");
  history.replaceState(null, "", `?room=${reply.code}&view=spectator`);
}

function attemptSpectatorAutoJoin() {
  if (state || !local.spectatorMode || !local.joinCode || local.spectatorJoining || local.spectatorAutoTried) return;
  local.spectatorAutoTried = true;
  joinAsSpectator(local.joinCode);
}

function rememberPlayer(data) {
  local.name = data.name || local.name;
  local.finalWord = data.finalWord || local.finalWord;
  sessionStorage.setItem("name", local.name);
  sessionStorage.setItem("finalWord", local.finalWord);
}

function pendingNames() {
  const names = state.players
    .filter((player) => player.connected && !player.ready)
    .map((player) => player.id === socket.id ? "dich" : player.name);
  return names.length ? names.join(", ") : "die Auflösung";
}

function pendingNamesForAudience() {
  const names = state.players
    .filter((player) => player.connected && !player.ready)
    .map((player) => player.name);
  return names.length ? names.join(", ") : "Auflösung";
}

function phaseLabel(phase) {
  return {
    LOBBY: "Lobby",
    VOTING: "Abstimmung",
    REVEAL: "Auflösung",
    DISCUSSION: "Diskussion",
    END_SCREEN: "Ende",
    FINAL_WORD: "Alles gesagt"
  }[phase] || phase;
}

function questionMeta(question) {
  if (!question) return "A oder B";
  return [question.packName, question.category, question.difficulty].filter(Boolean).join(" · ") || "A oder B";
}

function renderRoundTimer() {
  if (!state.timer || state.phase !== "VOTING") return "";
  const remaining = getTimerRemaining();
  const percent = getTimerPercent(remaining);
  const done = remaining <= 0;
  return `
    <div class="round-timer ${done ? "done" : ""}" id="roundTimer">
      <span>Auswahlzeit</span>
      <strong data-timer-text>${done ? "Zeit um" : formatTimer(remaining)}</strong>
      <div class="timer-track"><div class="timer-fill" data-timer-fill style="width:${percent}%"></div></div>
    </div>
  `;
}

function getQuestionTextFit(question) {
  const optionA = question?.optionA || "";
  const optionB = question?.optionB || "";
  const optionAScore = textScore(optionA);
  const optionBScore = textScore(optionB);

  return {
    optionAFont: optionFont(optionAScore),
    optionBFont: optionFont(optionBScore),
    optionALine: optionAScore > 75 ? 1.1 : 1.14,
    optionBLine: optionBScore > 75 ? 1.1 : 1.14
  };
}

function optionFont(score) {
  return fitRem(score, [
    [190, 0.9],
    [150, 0.98],
    [115, 1.08],
    [82, 1.18],
    [58, 1.38],
    [38, 1.62],
    [0, 1.95]
  ]);
}

function fitChoiceText() {
  document.querySelectorAll(".choice-button").forEach((button) => {
    const text = button.querySelector("[data-fit-text]");
    if (!text) return;

    text.style.fontSize = "";
    text.style.lineHeight = "";
    button.style.minHeight = "";

    const buttonStyle = getComputedStyle(button);
    const verticalPadding = parseFloat(buttonStyle.paddingTop) + parseFloat(buttonStyle.paddingBottom);
    const availableHeight = Math.max(38, button.clientHeight - verticalPadding);
    const minimumFontSize = window.matchMedia("(max-width: 520px)").matches ? 12 : 14;
    let currentFontSize = parseFloat(getComputedStyle(text).fontSize);

    while (currentFontSize > minimumFontSize && text.scrollHeight > availableHeight + 1) {
      currentFontSize -= 0.5;
      text.style.fontSize = `${currentFontSize}px`;
      text.style.lineHeight = "1.12";
    }

    if (text.scrollHeight > availableHeight + 1) {
      const neededHeight = Math.ceil(text.scrollHeight + verticalPadding + 10);
      button.style.minHeight = `${Math.max(button.clientHeight, neededHeight)}px`;
    }
  });
}

function fitRem(score, steps) {
  const match = steps.find(([threshold]) => score >= threshold);
  return match[1];
}

function textScore(text) {
  const normalized = String(text || "").trim();
  const longestWord = normalized.split(/\s+/).reduce((max, word) => Math.max(max, word.length), 0);
  return normalized.length + Math.max(0, longestWord - 16) * 2;
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}

function startTimerTicker() {
  clearInterval(timerTick);
  updateTimerDisplay();
  if (!state?.timer || state.phase !== "VOTING") return;
  timerTick = setInterval(updateTimerDisplay, 500);
}

function updateTimerDisplay() {
  const timer = document.querySelector("#roundTimer");
  if (!timer || !state?.timer) return;
  const remaining = getTimerRemaining();
  const done = remaining <= 0;
  timer.classList.toggle("done", done);
  const text = timer.querySelector("[data-timer-text]");
  const fill = timer.querySelector("[data-timer-fill]");
  if (text) text.textContent = done ? "Zeit um" : formatTimer(remaining);
  if (fill) fill.style.width = `${getTimerPercent(remaining)}%`;
}

function getTimerRemaining() {
  if (!state?.timer) return 0;
  const elapsedSinceServerState = Date.now() - (state.serverNow || Date.now());
  const estimatedServerNow = (state.serverNow || Date.now()) + elapsedSinceServerState;
  return Math.max(0, Math.ceil((state.timer.endsAt - estimatedServerNow) / 1000));
}

function getTimerPercent(remaining) {
  if (!state?.timer?.durationSeconds) return 0;
  return Math.max(0, Math.min(100, (remaining / state.timer.durationSeconds) * 100));
}

function formatTimer(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function timerLabel(seconds) {
  if (!seconds) return "kein Timer";
  return seconds === 60 ? "1 Minute" : `${seconds} Sekunden`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}

render();
