/* ──────────────── ÉTAT ──────────────── */
const state = {
  playerName: '',
  questions: [],
  current: 0,
  score: 0,
  streak: 0,
  maxStreak: 0,
  correct: 0,
  answers: [],
  startTime: null,
  totalTime: 0,
  timer: null,
  timerSec: 30,
  answered: false,
  config: {},
};

const TIMER_DURATION = 30;
const LB_KEY         = 'qa_leaderboard_v2';
const SESSION_KEY    = 'qa_session_v2';
const LAST_PLAYER_KEY = 'qa_lastPlayer';
const TOKEN_KEY      = 'qa_opentdb_token';

/* ──────────────── MAPPING CATÉGORIES → IDs opentdb ──────────────── */
const CATEGORY_IDS = {
  culture:     9,   
  histoire:    23,  
  geo:         22,  
  sciences:    17,  
  info:        18,  
  cinema:      11,  
  sport:       21,  
  litterature: 10,  
};

/* ──────────────── UTILITAIRES ──────────────── */
const $ = (id) => document.getElementById(id);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function toast(msg, type = 'info', delay = 2500) {
  const el = $('toast');
  el.textContent = msg;
  el.className = `show ${type}`;
  clearTimeout(el._to);
  el._to = setTimeout(() => { el.className = ''; }, delay);
}

function decodeHTML(str) {
  const txt = document.createElement('textarea');
  txt.innerHTML = str;
  return txt.value;
}

const CATEGORY_LABELS = {
  culture:     'General Knowledge',
  histoire:    'Histoiry',
  geo:         'Geography',
  sciences:    'Science & nature',
  info:        'Computer Science',
  cinema:      'Cinema & TV',
  sport:       'Sport',
  litterature: 'Literature',
};

const DIFF_LABELS = { easy: 'Easy', medium: 'Medium', hard: 'Difficult' };

/* ──────────────── TOKEN ANTI-DOUBLONS (opentdb) ──────────────── */
async function getOrFetchToken() {
  const cached = localStorage.getItem(TOKEN_KEY);
  if (cached) return cached;

  try {
    const res  = await fetch('https://opentdb.com/api_token.php?command=request');
    const data = await res.json();
    if (data.response_code === 0) {
      localStorage.setItem(TOKEN_KEY, data.token);
      return data.token;
    }
  } catch (e) {
    console.warn('Token opentdb non disponible, on continue sans :', e);
  }
  return null; 
}

async function resetToken() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  try {
    await fetch(`https://opentdb.com/api_token.php?command=reset&token=${token}`);
  } catch (e) {
  }
}

/* ──────────────── NORMALISATION DES QUESTIONS ──────────────── */
function normalizeQuestion(q) {
  return {
    question:   decodeHTML(q.question),
    correct:    decodeHTML(q.correct_answer),
    incorrect:  q.incorrect_answers.map(decodeHTML),
    category:   q.category,         
    difficulty: q.difficulty,
    choices:    shuffle([
      decodeHTML(q.correct_answer),
      ...q.incorrect_answers.map(decodeHTML),
    ]),
  };
}

/* ──────────────── NAVIGATION ÉCRANS ──────────────── */
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (id === 'leaderboard-screen') renderLeaderboard();
  if (id === 'home-screen') refreshHome();
}

function goHome() {
  clearTimer();
  showScreen('home-screen');
}

/* ──────────────── ACCUEIL : rafraîchissement ──────────────── */
function refreshHome() {
  // Bandeau reprise
  const session = getSession();
  if (session && session.questions && session.questions.length > 0) {
    $('resume-banner').style.display = 'block';
    $('resume-info-text').textContent =
      `${session.playerName || 'Anonyme'} · Question ${session.current + 1}/${session.questions.length} · ${session.score} pts`;
  } else {
    $('resume-banner').style.display = 'none';
  }

  // Meilleur score
  const best = getBestScore();
  if (best) {
    $('best-score-section').style.display = 'block';
    $('best-score-display').textContent = `${best.score} pts`;
    $('best-player-display').textContent = `Par ${best.name} · ${best.date}`;
  } else {
    $('best-score-section').style.display = 'none';
  }

  
  const lastPlayer = localStorage.getItem(LAST_PLAYER_KEY);
  if (lastPlayer) $('player-name').value = lastPlayer;
}

/* ──────────────── PRÉPARATION DES QUESTIONS (AJAX) ──────────────── */
async function fetchQuestions(cfg) {
  showScreen('loading-screen');
  $('loading-text').textContent = 'Connexion à Open Trivia DB…';
  $('loading-text').style.display = 'block';
  $('loading-error').style.display = 'none';

  try {
    
    const token = await getOrFetchToken();

    const params = new URLSearchParams({
      amount: cfg.amount,
      type:   'multiple',
      ...(token          && { token }),
      ...(cfg.difficulty && { difficulty: cfg.difficulty }),
      ...(cfg.category   && { category: CATEGORY_IDS[cfg.category] }),
    });

    $('loading-text').textContent = 'Loading questions...';

    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 8000);

    const res = await fetch(`https://opentdb.com/api.php?${params}`, {
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) throw new Error(`Network Error : ${res.status}`);

    const data = await res.json();

    //Gestion codes d'erreur de l'API opentdb
    if (data.response_code === 1) {
      
      throw new Error('Not enough questions available for these filters. Try with fewer questions or broader criteria.');
    }
    if (data.response_code === 2) {
      throw new Error("Invalid parameter sent to the API. Check your filters.");
    }
    // Token not found / invalid (opentdb response_code 3)
    if (data.response_code === 3) {
      // Remove cached token and retry - getOrFetchToken will request a new one
      localStorage.removeItem(TOKEN_KEY);
      toast("Token invalide ou introuvable, récupération d'un nouveau token…", 'info', 1800);
      await sleep(600);
      return fetchQuestions(cfg);
    }
    if (data.response_code === 4) {
      
      await resetToken();
      localStorage.removeItem(TOKEN_KEY);
      toast('Token réinitialisé, relance automatique…', 'info', 1800);
      await sleep(600);
      return fetchQuestions(cfg); 
    }
    if (data.response_code !== 0) {
      throw new Error(`Erreur API opentdb (code ${data.response_code})`);
    }

    
    const questions = data.results.map(normalizeQuestion);

    $('loading-text').textContent = `${questions.length} questions ready !`;
    await sleep(300);

    startQuiz(questions, cfg);

  } catch (err) {
    let msg = err.message;
    if (err.name === 'AbortError') {
      msg = 'Délai dépassé (8s). Vérifie ta connexion internet et réessaie.';
    }
    $('loading-error').style.display = 'block';
    $('error-msg').textContent = `⚠ ${msg}`;
    $('loading-text').style.display = 'none';
    console.error('Erreur fetchQuestions:', err);
  }
}

/* ──────────────── DÉMARRAGE / REPRISE ──────────────── */
function startGame() {
  const name   = $('player-name').value.trim() || 'Anonyme';
  const amount = parseInt($('amount').value);
  const cat    = $('category').value;
  const diff   = $('difficulty').value;

  localStorage.setItem(LAST_PLAYER_KEY, name);
  sessionStorage.removeItem(SESSION_KEY); 

  const cfg = { amount, category: cat, difficulty: diff, playerName: name };
  state.config = cfg;

  fetchQuestions(cfg);
}

function startQuiz(questions, cfg, resume = null) {
  state.questions  = questions;
  state.config     = cfg;
  state.playerName = cfg.playerName || 'Anonyme';
  state.startTime  = resume ? (Date.now() - (resume.elapsed || 0)) : Date.now();

  if (resume) {
    state.current   = resume.current;
    state.score     = resume.score;
    state.streak    = resume.streak;
    state.maxStreak = resume.maxStreak;
    state.correct   = resume.correct;
    state.answers   = resume.answers || [];
  } else {
    state.current   = 0;
    state.score     = 0;
    state.streak    = 0;
    state.maxStreak = 0;
    state.correct   = 0;
    state.answers   = [];
  }

  buildProgressSteps(questions.length);
  $('live-player-val').textContent = state.playerName;
  $('q-total').textContent = questions.length;

  showScreen('quiz-screen');
  renderQuestion();
}

async function resumeSession() {
  const session = getSession();
  if (!session) return;
  showScreen('loading-screen');
  $('loading-text').textContent = 'Restauration de ta partie…';
  $('loading-error').style.display = 'none';
  await sleep(500);
  startQuiz(session.questions, session.config, session);
  toast('Partie restaurée !', 'success');
}

function clearSession() {
  if (!confirm('Effacer définitivement cette partie ? Elle ne pourra plus être reprise.')) return;
  sessionStorage.removeItem(SESSION_KEY);
  $('resume-banner').style.display = 'none';
  toast('Partie supprimée', 'warning');
}

function abandonGame() {
  if (!confirm('Voulez-vous vraiment abandonner cette partie ? Vous pourrez la reprendre depuis l\'accueil.')) return;
  clearTimer();
  goHome();
}

/* ──────────────── RENDU D'UNE QUESTION ──────────────── */
function renderQuestion() {
  const q = state.questions[state.current];
  if (!q) { finishGame(); return; }

  state.answered = false;

  
  $('q-num').textContent = state.current + 1;
  $('question-text').textContent = q.question;
  $('question-number').textContent = `Question ${state.current + 1}`;

  
  $('q-category').textContent = CATEGORY_LABELS[q.category] || q.category;
  const diffEl = $('q-difficulty');
  diffEl.textContent = DIFF_LABELS[q.difficulty] || q.difficulty;
  diffEl.className = `difficulty-badge diff-${q.difficulty}`;

  
  $('live-score-val').textContent   = state.score;
  $('live-streak-val').textContent  = state.streak;
  $('live-correct-val').textContent = state.correct;

  
  const fb = $('feedback');
  fb.style.display = 'none';
  fb.className = '';

  $('next-btn').disabled = true;

  const grid = $('answers-grid');
  grid.innerHTML = '';
  const keys = ['A', 'B', 'C', 'D'];
  q.choices.forEach((choice, i) => {
    const btn = document.createElement('button');
    btn.className = 'answer-btn';
    btn.setAttribute('data-choice', choice);
    btn.innerHTML = `
      <span class="key-label" data-key="${keys[i]}"></span>
      <span class="answer-text">${choice}</span>
    `;
    btn.addEventListener('click', () => selectAnswer(choice, btn));
    grid.appendChild(btn);
  });

  updateProgressSteps();
  startTimer();
}

/* ──────────────── SÉLECTION DE RÉPONSE ──────────────── */
function selectAnswer(choice, btn) {
  if (state.answered) return;
  state.answered = true;
  clearTimer();

  const q = state.questions[state.current];
  const isCorrect = choice === q.correct;

  document.querySelectorAll('.answer-btn').forEach(b => {
    b.disabled = true;
    const c = b.getAttribute('data-choice');
    if (c === q.correct) {
      b.classList.add('correct');
    } else if (b === btn && !isCorrect) {
      b.classList.add('wrong');
    } else {
      b.classList.add('reveal-correct');
    }
  });

  const timeBonus  = Math.round(state.timerSec * 3.33);
  const basePoints = isCorrect ? 100 : 0;
  let gained = 0;

  if (isCorrect) {
    state.streak++;
    state.maxStreak = Math.max(state.maxStreak, state.streak);
    state.correct++;
    const mult = state.streak >= 5 ? 2 : state.streak >= 3 ? 1.5 : 1;
    gained = Math.round((basePoints + timeBonus) * mult);
    state.score += gained;

    const fb = $('feedback');
    fb.className = 'correct';
    fb.style.display = 'block';
    if (state.streak >= 5)      fb.textContent = `🔥 En feu ! Série de ${state.streak} — +${gained} pts`;
    else if (state.streak >= 3) fb.textContent = `⚡ Série de ${state.streak} ! +${gained} pts`;
    else                        fb.textContent = `✅ Bonne réponse ! +${gained} pts`;

    updateProgressSteps('correct');
  } else {
    state.streak = 0;
    const fb = $('feedback');
    fb.className = 'wrong';
    fb.style.display = 'block';
    fb.textContent = `❌ Mauvaise réponse. La bonne était : ${q.correct}`;

    $('question-text').parentElement.classList.add('shake');
    setTimeout(() => $('question-text').parentElement.classList.remove('shake'), 400);

    updateProgressSteps('wrong');
  }

  $('live-score-val').textContent   = state.score;
  $('live-streak-val').textContent  = state.streak;
  $('live-correct-val').textContent = state.correct;

  state.answers.push({
    question: q.question,
    correct:  q.correct,
    chosen:   choice,
    ok:       isCorrect,
  });

  saveSession();
  $('next-btn').disabled = false;

  if (state.current >= state.questions.length - 1) {
    $('next-btn').textContent = 'Voir les résultats →';
  }
}

function nextQuestion() {
  state.current++;
  if (state.current >= state.questions.length) {
    finishGame();
  } else {
    $('next-btn').textContent = 'Question suivante →';
    renderQuestion();
  }
}

/* ──────────────── TIMER ──────────────── */
function startTimer() {
  clearTimer();
  state.timerSec = TIMER_DURATION;
  updateTimerDOM();
  state.timer = setInterval(() => {
    state.timerSec--;
    updateTimerDOM();
    if (state.timerSec <= 0) {
      clearTimer();
      timeOut();
    }
  }, 1000);
}

function updateTimerDOM() {
  const pct = (state.timerSec / TIMER_DURATION) * 100;
  const bar = $('timer-bar');
  const num = $('timer-num');
  bar.style.width = pct + '%';
  num.textContent = state.timerSec;
  const cls = state.timerSec <= 5 ? 'danger' : state.timerSec <= 10 ? 'warn' : '';
  bar.className = 'timer-bar' + (cls ? ' ' + cls : '');
  num.className = 'timer-num' + (cls ? ' ' + cls : '');
}

function clearTimer() {
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
}

function timeOut() {
  if (state.answered) return;
  state.answered = true;

  const q = state.questions[state.current];
  state.streak = 0;

  document.querySelectorAll('.answer-btn').forEach(b => {
    b.disabled = true;
    if (b.getAttribute('data-choice') === q.correct) b.classList.add('correct');
    else b.classList.add('reveal-correct');
  });

  const fb = $('feedback');
  fb.className = 'wrong';
  fb.style.display = 'block';
  fb.textContent = `⏱ Temps écoulé ! La réponse était : ${q.correct}`;

  state.answers.push({ question: q.question, correct: q.correct, chosen: null, ok: false });
  updateProgressSteps('wrong');
  saveSession();

  $('live-streak-val').textContent = '0';
  $('next-btn').disabled = false;
  if (state.current >= state.questions.length - 1) {
    $('next-btn').textContent = 'Voir les résultats →';
  }
}

/* ──────────────── PROGRESSION ──────────────── */
function buildProgressSteps(total) {
  const c = $('progress-steps');
  c.innerHTML = '';
  for (let i = 0; i < total; i++) {
    const dot = document.createElement('div');
    dot.className = 'step-dot';
    dot.id = `step-${i}`;
    c.appendChild(dot);
  }
}

function updateProgressSteps(result = null) {
  const idx = state.current;
  if (result && idx >= 0) {
    const dot = $(`step-${idx}`);
    if (dot) dot.className = `step-dot ${result === 'correct' ? 'done' : 'wrong'}`;
  }
  const next = $(`step-${idx + 1}`);
  if (next) next.className = 'step-dot current';
  if (!result) {
    const cur = $(`step-${idx}`);
    if (cur) cur.className = 'step-dot current';
  }
}

/* ──────────────── FIN DE PARTIE ──────────────── */
function finishGame() {
  clearTimer();
  state.totalTime = Math.round((Date.now() - state.startTime) / 1000);
  sessionStorage.removeItem(SESSION_KEY);

  const total    = state.questions.length;
  const correct  = state.correct;
  const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;

  $('big-score').textContent       = state.score;
  $('stat-correct').textContent    = correct;
  $('stat-wrong').textContent      = total - correct;
  $('stat-accuracy').textContent   = accuracy + '%';
  $('stat-streak').textContent     = state.maxStreak;
  $('stat-time').textContent       = formatTime(state.totalTime);
  $('result-subtitle').textContent = `${state.playerName} · ${correct}/${total} bonnes réponses`;

  const ratio = correct / total;
  let emoji, title;
  if (ratio === 1)       { emoji = '🏆'; title = 'Sans-faute !'; }
  else if (ratio >= 0.8) { emoji = '🎯'; title = 'Excellent !'; }
  else if (ratio >= 0.6) { emoji = '💪'; title = 'Bien joué !'; }
  else if (ratio >= 0.4) { emoji = '🙂'; title = 'Honorable...'; }
  else                   { emoji = '😅'; title = 'À retravailler !'; }
  $('result-emoji').textContent = emoji;
  $('result-title').textContent = title;

  const isNewBest = saveScore(state.playerName, state.score, correct, total);
  $('new-best-banner').style.display = isNewBest ? 'block' : 'none';

  renderReview();
  showScreen('results-screen');
}

function formatTime(secs) {
  if (secs < 60) return secs + 's';
  return `${Math.floor(secs / 60)} min ${secs % 60}s`;
}

function renderReview() {
  const list = $('review-list');
  list.innerHTML = '';
  state.answers.forEach((a, i) => {
    const div = document.createElement('div');
    div.className = 'review-item';
    const ansHTML = a.ok
      ? `<span class="correct-ans">✓ ${a.correct}</span>`
      : `<span class="wrong-ans">${a.chosen || 'Temps écoulé'}</span><span class="correct-ans">→ ${a.correct}</span>`;
    div.innerHTML = `
      <div class="review-icon ${a.ok ? 'ok' : 'ko'}">${a.ok ? '✓' : '✕'}</div>
      <div style="flex:1; min-width:0;">
        <div class="review-q">${i + 1}. ${a.question}</div>
        <div class="review-a">${ansHTML}</div>
      </div>
    `;
    list.appendChild(div);
  });
}

/* ──────────────── CLASSEMENT (localStorage) ──────────────── */
function saveScore(name, score, correct, total) {
  const lb       = getLeaderboard();
  const previous = lb.filter(e => e.name.toLowerCase() === name.toLowerCase());
  const prevBest = previous.length ? Math.max(...previous.map(e => e.score)) : -1;
  const isNewBest = score > prevBest;

  const entry = {
    correct: correct,
    date:    new Date().toLocaleDateString('fr-FR'),
    name:    name,
    score:   score,
    total:   total,
    ts:      Date.now(),
  };

  lb.push(entry);
  lb.sort((a, b) => b.score - a.score);
  localStorage.setItem(LB_KEY, JSON.stringify(lb.slice(0, 50)));
  return isNewBest;
}

function getLeaderboard() {
  try { return JSON.parse(localStorage.getItem(LB_KEY)) || []; }
  catch { return []; }
}

function getBestScore() {
  const lb = getLeaderboard();
  return lb.length ? lb[0] : null;
}

function clearLeaderboard() {
  if (!confirm('Effacer définitivement tout le classement ?')) return;
  localStorage.removeItem(LB_KEY);
  renderLeaderboard();
  toast('Classement effacé', 'warning');
}

function renderLeaderboard() {
  const lb   = getLeaderboard();
  const list = $('leaderboard-list');
  list.innerHTML = '';
  if (lb.length === 0) {
    list.innerHTML = `
      <div class="lb-empty">
        <div class="icon">🏅</div>
        <p>Aucune partie enregistrée pour l'instant.<br>Lance une partie pour apparaître ici !</p>
      </div>`;
    return;
  }
  const medals     = ['🥇', '🥈', '🥉'];
  const rankClasses = ['gold', 'silver', 'bronze'];
  lb.forEach((entry, i) => {
    const row = document.createElement('div');
    row.className = 'lb-row';
    row.innerHTML = `
      <div class="lb-rank ${i < 3 ? rankClasses[i] : ''}">${i < 3 ? medals[i] : `#${i + 1}`}</div>
      <div class="lb-info">
        <div class="lb-player">${entry.name}</div>
        <div class="lb-meta">${entry.correct}/${entry.total} bonnes rép. · ${entry.date}</div>
      </div>
      <div class="lb-score-val">${entry.score} pts</div>
    `;
    list.appendChild(row);
  });
}

/* ──────────────── SESSION (sessionStorage) ──────────────── */
function saveSession() {
  const s = {
    questions:  state.questions,
    current:    state.current,
    score:      state.score,
    streak:     state.streak,
    maxStreak:  state.maxStreak,
    correct:    state.correct,
    answers:    state.answers,
    config:     state.config,
    playerName: state.playerName,
    elapsed:    Date.now() - state.startTime,
  };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
}

function getSession() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)); }
  catch { return null; }
}

/* ──────────────── RACCOURCIS CLAVIER ──────────────── */
document.addEventListener('keydown', (e) => {
  const keyMap = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
  const idx = keyMap[e.key.toLowerCase()];

  if (idx !== undefined && $('quiz-screen').classList.contains('active') && !state.answered) {
    const btns = document.querySelectorAll('.answer-btn');
    if (btns[idx]) btns[idx].click();
  }
  if (e.key === 'Enter' && $('quiz-screen').classList.contains('active')) {
    const nb = $('next-btn');
    if (!nb.disabled) nb.click();
  }
});

/* ──────────────── INIT ──────────────── */
document.addEventListener('DOMContentLoaded', () => {
  refreshHome();
  getOrFetchToken().catch(() => {});
  setTimeout(() => toast('Welcome to QuizYasmine', 'info', 2200), 250);
});