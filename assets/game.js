const screen = document.querySelector('#screen');
const join = document.querySelector('#join');
const nicknameInput = document.querySelector('#nickname');
const rankingDialog = document.querySelector('#ranking-dialog');
const rankingContent = document.querySelector('#ranking-content');
const storageKey = 'beyond-the-playlist.player.v2';

function saved(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Some in-app browsers disable storage. The current session can still play.
  }
}

function newPlayerId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const playerId = saved(storageKey) || newPlayerId();
save(storageKey, playerId);
nicknameInput.value = saved(storageKey + '.nickname') || '';

function addSnow() {
  const field = document.querySelector('#flakes');
  const particles = document.createDocumentFragment();
  for (let i = 0; i < 18; i++) {
    const flake = document.createElement('span');
    flake.className = 'flake';
    flake.style.setProperty('--x', Math.random() * 100 + '%');
    flake.style.setProperty('--size', 1 + Math.random() * 2.8 + 'px');
    flake.style.setProperty('--time', 8 + Math.random() * 11 + 's');
    flake.style.setProperty('--delay', -Math.random() * 20 + 's');
    particles.append(flake);
  }
  field.append(particles);
}
addSnow();

const soundButton = document.querySelector('#sound');
let soundEnabled = saved(storageKey + '.sound') !== 'off';
function updateSoundButton() {
  soundButton.textContent = soundEnabled ? '音效开' : '音效关';
  soundButton.setAttribute('aria-pressed', String(soundEnabled));
}
const effects = Object.fromEntries(['correct', 'wrong', 'finish'].map(name => {
  const audio = new Audio('./assets/sounds/' + name + '.wav');
  audio.preload = 'auto';
  return [name, audio];
}));
function playEffect(name) {
  if (!soundEnabled) return;
  const audio = effects[name];
  audio.currentTime = 0;
  audio.play().catch(() => {});
}
soundButton.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  updateSoundButton();
  save(storageKey + '.sound', soundEnabled ? 'on' : 'off');
  if (soundEnabled) playEffect('correct');
});
updateSoundButton();

function message(error) {
  return error instanceof TypeError || error.name === 'TimeoutError' || error instanceof SyntaxError
    ? '连接暂时有问题，请重试。' : error.message;
}

function setError(element, text = '') {
  element.textContent = text;
  element.hidden = !text;
}

function focusHeading() {
  screen.querySelector('h1').focus({preventScroll: true});
  window.scrollTo(0, 0);
}

let round;
let answers = [];
let score = 0;

async function start(nickname, button, error) {
  if (button.disabled) return;
  setError(error);
  button.disabled = true;
  button.textContent = '抽取唱片中…';
  try {
    round = await gameSession.start(nickname);
    save(storageKey + '.nickname', round.nickname);
    answers = [];
    score = 0;
    question();
  } catch (failure) {
    setError(error, message(failure));
    button.textContent = button.id === 'replay' ? '再玩一局' : '开始游戏';
    button.disabled = false;
  }
}

join.addEventListener('submit', event => {
  event.preventDefault();
  const nickname = nicknameInput.value.trim();
  const error = document.querySelector('#join-error');
  if (!nickname || [...nickname].length > 18) {
    setError(error, '请输入 1–18 个字符的昵称。');
    nicknameInput.focus();
    return;
  }
  void start(nickname, document.querySelector('#start'), error);
});

function question() {
  const index = answers.length;
  const card = round.cards[index];
  const numberOfCards = round.cards.length;
  screen.innerHTML = `
    <section class="game" aria-label="专辑归类">
      <div class="gamehead"><span>第 ${index + 1} / ${numberOfCards} 张</span>
        <strong><b id="points">${score}</b> 分</strong>
      </div>
      <div class="track" role="progressbar" aria-label="答题进度" aria-valuemin="0" aria-valuemax="${numberOfCards}" aria-valuenow="${index}">
        <span style="width:${index / numberOfCards * 100}%"></span>
      </div>
      <p class="round-mode">${round.roundId ? '联网参赛 · 完成后计入总榜' : '练习局 · 排行榜未连接，本局不计入总榜'}</p>
      <div class="question-grid">
        <figure class="album-art"><img width="384" height="384" alt=""></figure>
        <div class="album">
          <h1 tabindex="-1"></h1>
          <p class="artist"></p>
          <p class="prompt" id="prompt">这张专辑最早发行于哪个年代？</p>
          <div class="choices" role="group" aria-labelledby="prompt"></div>
          <p class="error" id="answer-error" role="status" hidden></p>
          <div class="feedback" aria-live="polite"></div>
          <button class="primary next" hidden>${index + 1 === numberOfCards ? '查看成绩和排名' : '下一张'}</button>
        </div>
      </div>
    </section>`;
  screen.querySelector('h1').textContent = card.title;
  screen.querySelector('.artist').textContent = card.artist;
  const image = screen.querySelector('img');
  image.src = card.cover;
  image.alt = card.title + ' 专辑封面';
  const container = screen.querySelector('.choices');
  const next = screen.querySelector('.next');
  const error = screen.querySelector('#answer-error');
  const choices = round.eras.map((label, choice) => {
    const button = document.createElement('button');
    button.className = 'choice';
    button.textContent = label;
    button.addEventListener('click', () => void submit(choice));
    container.append(button);
    return button;
  });
  next.addEventListener('click', () => answers.length === numberOfCards ? summary() : question());
  focusHeading();

  async function submit(choice) {
    if (choices[choice].disabled) return;
    setError(error);
    choices.forEach(button => { button.disabled = true; });
    choices[choice].classList.add('pending');
    try {
      const result = gameSession.answer(index, choice);
      answers.push(result);
      score = result.score;
      choices[choice].classList.remove('pending');
      choices[result.correct].classList.add('correct');
      const hit = result.recordedChoice === result.correct;
      playEffect(hit ? 'correct' : 'wrong');
      if (!hit) choices[result.recordedChoice].classList.add('wrong');
      screen.querySelector('#points').textContent = score;
      const track = screen.querySelector('.track');
      track.setAttribute('aria-valuenow', index + 1);
      track.firstElementChild.style.width = (index + 1) / numberOfCards * 100 + '%';
      const feedback = screen.querySelector('.feedback');
      feedback.classList.add('active');
      const headline = document.createElement('strong');
      headline.textContent = (hit ? '答对了，+10 分' : '这题得 0 分') + ' · ' + result.year + ' 年发行';
      const story = document.createElement('p');
      story.textContent = result.story;
      const source = document.createElement('a');
      source.href = result.source;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.textContent = '在 Apple Music 查看专辑';
      feedback.replaceChildren(headline, story, source);
      next.hidden = false;
      next.focus({preventScroll: true});
      next.scrollIntoView({block: 'nearest'});
    } catch (failure) {
      setError(error, message(failure));
      choices[choice].classList.remove('pending');
      choices.forEach(button => { button.disabled = false; });
      choices[choice].focus();
    }
  }
}

function paragraph(text, className) {
  const node = document.createElement('p');
  node.className = className;
  node.textContent = text;
  return node;
}

function addLeaderboardBody(container, {leaders, mine, total}) {
  if (mine) {
    container.append(paragraph('你的排名：第 ' + mine.place + ' 名 / ' + total +
      ' 位玩家 · 最高 ' + mine.score + ' 分', 'my-rank'));
  }
  if (!leaders.length) {
    container.append(paragraph('还没有成绩。完成一局 10 题就可以上榜。', 'board-status'));
    return;
  }
  const list = document.createElement('ol');
  list.className = 'board-list';
  for (const row of leaders) {
    const item = document.createElement('li');
    if (row.mine) item.className = 'mine';
    for (const [name, text] of [
      ['place', String(row.place).padStart(2, '0')],
      ['rank-name', row.nickname + (row.mine ? '（你）' : '')],
      ['rank-score', row.score + ' 分'],
    ]) {
      const column = document.createElement('span');
      column.className = name;
      column.textContent = text;
      item.append(column);
    }
    list.append(item);
  }
  container.append(list, paragraph('展示前 5 名。每位玩家保留最高分，同分时先取得该分数的玩家排在前面。', 'rank-note'));
}

async function loadLeaderboard(container) {
  const loading = paragraph('正在加载排行榜…', 'board-status');
  container.replaceChildren(loading);
  try {
    const data = await gameSession.leaderboard();
    if (!container.contains(loading)) return;
    container.replaceChildren();
    addLeaderboardBody(container, data);
  } catch (error) {
    if (!container.contains(loading)) return;
    container.replaceChildren(paragraph(message(error), 'error'));
  }
  const refresh = document.createElement('button');
  refresh.className = 'outline board-refresh';
  refresh.textContent = '刷新排名';
  refresh.addEventListener('click', () => void loadLeaderboard(container));
  container.append(refresh);
}

document.querySelector('#leaderboard').addEventListener('click', () => {
  rankingDialog.showModal();
  void loadLeaderboard(rankingContent);
});

function summary() {
  playEffect('finish');
  screen.innerHTML = `
    <section class="summary">
      <div class="result-card">
        <p class="kicker" id="player-name"></p>
        <h1 tabindex="-1">你的唱片架</h1>
        <p class="score">${score} <span>/ ${answers.length * 10} 分</span></p>
        <p class="finish-message"></p>
        <details class="encore"><summary>打开隐藏曲目 ♫</summary><p></p></details>
        <details><summary>回顾这局唱片</summary><ol></ol></details>
        <button class="primary" id="replay">再玩一局</button>
        <a class="outline report-link" href="#report-title">看听歌报告</a>
        <p class="error" id="replay-error" role="status" hidden></p>
      </div>
      <section class="board" id="result-board" aria-labelledby="board-title">
        <h2 id="board-title">排行榜</h2>
        <div aria-live="polite" id="result-ranking"></div>
      </section>
      <section class="report" aria-labelledby="report-title">
        <div class="report-heading">
          <h2 id="report-title">你的听歌报告</h2>
          <p class="report-note">根据这一局对专辑发行年代的判断生成。</p>
        </div>
        <p class="report-highlight"></p>
        <div class="report-stats"></div>
        <div class="report-discovery"></div>
      </section>
    </section>`;
  screen.querySelector('#player-name').textContent = round.nickname;
  const missed = answers.filter(answer => answer.recordedChoice !== answer.correct);
  const hits = answers.length - missed.length;
  screen.querySelector('.finish-message').textContent = hits === answers.length
    ? '满分！整架唱片都归位了。' : '本轮完成，你归对了 ' + hits + ' 张唱片。';
  if (!round.roundId) screen.querySelector('.finish-message').append(' 本局为练习成绩。');
  addCelebration(screen.querySelector('.result-card'), hits === answers.length);
  const encore = missed[0] ?? answers[answers.length - 1];
  screen.querySelector('.encore p').textContent = missed.length
    ? '返场推荐《' + encore.track + '》。再听一次，下局也许就能认出它。'
    : '满分返场曲《' + encore.track + '》。把最后一张唱片再听一遍吧！';
  addReport(missed);
  const list = screen.querySelector('.result-card ol');
  for (const [index, result] of answers.entries()) {
    const item = document.createElement('li');
    const title = document.createElement('span');
    title.textContent = round.cards[index].title;
    const points = document.createElement('span');
    points.textContent = result.year + ' · ' + (result.recordedChoice === result.correct ? '+10' : '+0');
    item.append(title, points);
    list.append(item);
  }
  const replay = screen.querySelector('#replay');
  replay.addEventListener('click', () => void start(round.nickname, replay, screen.querySelector('#replay-error')));
  focusHeading();
  void loadLeaderboard(screen.querySelector('#result-ranking'));
}

function addCelebration(card, perfect) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const shower = document.createElement('div');
  shower.className = 'celebration';
  shower.setAttribute('aria-hidden', 'true');
  const colors = ['#e0c38b', '#f9f2e5', '#bc6573', '#8db69a'];
  const count = perfect ? 38 : 23;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.textContent = i % 5 === 0 ? '✦' : '▪';
    piece.style.setProperty('--x', Math.random() * 100 + '%');
    piece.style.setProperty('--drift', (Math.random() - 0.5) * 100 + 'px');
    piece.style.setProperty('--turn', (Math.random() - 0.5) * 660 + 'deg');
    piece.style.setProperty('--delay', Math.random() * 450 + 'ms');
    piece.style.color = colors[i % colors.length];
    shower.append(piece);
  }
  card.append(shower);
  window.setTimeout(() => shower.remove(), 2350);
}

function countsFor(labels, classify) {
  return labels.map(label => {
    const group = answers.filter(answer => classify(answer) === label);
    const correct = group.filter(answer => answer.recordedChoice === answer.correct).length;
    return {label, correct, total: group.length, rate: group.length ? correct / group.length : 0};
  });
}

function statCard(title, groups) {
  const card = document.createElement('section');
  card.className = 'stat-card';
  const heading = document.createElement('h3');
  heading.textContent = title;
  card.append(heading);
  for (const {label, total, correct, rate} of groups) {
    const row = document.createElement('div');
    row.className = 'stat-row';
    const caption = document.createElement('div');
    caption.className = 'stat-caption';
    const name = document.createElement('span');
    name.textContent = label;
    const value = document.createElement('span');
    value.textContent = total ? correct + ' / ' + total + ' 题 · ' + Math.round(rate * 100) + '%' : '本局未抽到';
    caption.append(name, value);
    const bar = document.createElement('div');
    bar.className = 'stat-bar';
    bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.style.width = rate * 100 + '%';
    bar.append(fill);
    row.append(caption, bar);
    card.append(row);
  }
  return card;
}

function addReport(missed) {
  const eras = countsFor(round.eras, answer => round.eras[answer.correct]);
  const categories = countsFor(['华语流行', 'K-pop'], answer => answer.category);
  const highest = Math.max(...eras.map(row => row.rate));
  const strongest = eras.filter(row => row.rate === highest).map(row => row.label).join('、');
  const highlight = screen.querySelector('.report-highlight');
  highlight.textContent = highest === 0
    ? '从一张陌生唱片开始。下面有这局的重听线索。'
    : '你这局最熟悉的年代：' + strongest + '。';
  screen.querySelector('.report-stats').append(statCard('按发行年代', eras), statCard('按音乐类别', categories));

  const discovery = screen.querySelector('.report-discovery');
  const title = document.createElement('h3');
  title.textContent = missed.length ? '错题唱片导读' : '满分返场';
  discovery.append(title);
  const list = document.createElement('div');
  list.className = 'discovery-list';
  const selections = missed.length ? missed : answers.slice(-1);
  for (const result of selections) {
    const index = answers.indexOf(result);
    const card = round.cards[index];
    const item = document.createElement('details');
    item.className = 'discovery-card';
    item.open = result === selections[0];
    const summary = document.createElement('summary');
    const image = document.createElement('img');
    image.src = card.cover;
    image.alt = '';
    image.width = 54;
    image.height = 54;
    image.loading = 'lazy';
    const name = document.createElement('span');
    const album = document.createElement('strong');
    album.textContent = card.title;
    const metadata = document.createElement('small');
    metadata.textContent = card.artist + ' · ' + result.year + ' 年';
    name.append(album, metadata);
    summary.append(image, name);
    const body = document.createElement('div');
    body.className = 'discovery-body';
    const link = document.createElement('a');
    link.href = result.source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '在 Apple Music 查看专辑';
    body.append(paragraph(result.context, 'context'), paragraph('推荐先听《' + result.track + '》', 'track-pick'), link);
    item.append(summary, body);
    list.append(item);
  }
  discovery.append(list);
}
