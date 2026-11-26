// The published site only contacts the configured scoreboard. Practice works offline.
const gameSession = (() => {
  const eras = ['1970–1999', '2000–2014', '2015–2026'];
  let current;
  let pendingInMemory = [];
  const pendingKey = 'album-eras.pending.v1';
  const apiBase = (window.SCOREBOARD_URL || '').replace(/\/$/, '');

  async function request(path, body = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await fetch(apiBase + '/' + path, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        signal: controller.signal, body: JSON.stringify({playerId, ...body})
      });
      const data = await response.json();
      if (!response.ok) {
        const error = new Error(data.error || '排行榜服务暂时不可用。');
        error.status = response.status;
        throw error;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  function practiceCards() {
    const deck = ALBUMS.map((_, index) => index);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck.slice(0, 10);
  }

  function pending() {
    try {
      const rows = JSON.parse(saved(pendingKey) || 'null');
      if (Array.isArray(rows)) return rows;
    } catch { /* Storage unavailable. */ }
    return pendingInMemory;
  }

  function storePending(rows) {
    pendingInMemory = rows;
    save(pendingKey, JSON.stringify(rows));
  }

  async function uploadPending() {
    for (const item of pending()) {
      try {
        await request('finish', {roundId: item.roundId, choices: item.choices});
      } catch (error) {
        if (error.status !== 400) throw new Error('成绩已暂存。联网后点击“刷新排名”可重新提交。');
        storePending(pending().filter(row => row.roundId !== item.roundId));
        throw error;
      }
      storePending(pending().filter(row => row.roundId !== item.roundId));
    }
  }

  async function start(nickname) {
    let game;
    if (apiBase) {
      try { game = await request('start', {nickname}); }
      catch { /* A temporarily unreachable scoreboard must not block the quiz. */ }
    }
    current = {ids: game ? game.cards : practiceCards(), roundId: game?.roundId,
      choices: [], score: 0};
    return {nickname, roundId: current.roundId, eras, cards: current.ids.map(id => ALBUMS[id])};
  }

  function answer(index, choice) {
    if (index !== current.choices.length || !Number.isInteger(choice) || choice < 0 || choice > 2) {
      throw new Error('请按顺序作答。');
    }
    const album = ALBUMS[current.ids[index]];
    current.choices.push(choice);
    if (choice === album.correct) current.score += 10;
    if (current.choices.length === 10 && current.roundId) {
      storePending([...pending(), {roundId: current.roundId, choices: [...current.choices]}]);
    }
    return {...album, recordedChoice: choice, score: current.score};
  }

  async function leaderboard() {
    if (!apiBase) throw new Error('共享排行榜尚未连接。当前可完整体验练习局。');
    await uploadPending();
    return request('leaderboard');
  }

  return {start, answer, leaderboard};
})();
