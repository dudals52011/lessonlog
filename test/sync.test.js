import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSyncer, pullSince, PULL_OVERLAP_MS } from '../src/sync.js';
import { emptyState, addNote, addEntry, pendingCount } from '../src/core/model.js';

const CODE = 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF';

/** sync_push / sync_pull 흉내. synced_at은 push "시작" 시각으로 찍고, 커밋은 commit()을 불러야 보인다. */
function fakeServer() {
  let clock = Date.UTC(2026, 10, 28, 0, 0, 0);
  const tick = (ms = 1000) => new Date((clock += ms)).toISOString();
  const rows = { notes: [], entries: [] };
  const uncommitted = [];
  return {
    tick,
    rows,
    commit() {
      for (const r of uncommitted.splice(0)) rows[r.kind].push(r.row);
    },
    autoCommit: true,
    failPush: false,
    async push(code, payload) {
      if (this.failPush) throw Object.assign(new Error('서버 오류 (500)'), { offline: false });
      const t = tick();
      for (const kind of ['notes', 'entries']) {
        for (const row of payload[kind]) uncommitted.push({ kind, row: { ...row, synced_at: t } });
      }
      if (this.autoCommit) this.commit();
      return t;
    },
    async pull(code, since) {
      const now = tick();
      const s = since ? Date.parse(since) : -Infinity;
      const pick = (kind) => rows[kind].filter((r) => Date.parse(r.synced_at) > s);
      return { server_time: now, notes: pick('notes'), entries: pick('entries') };
    },
  };
}

function device(server) {
  const state = emptyState();
  state.code = CODE;
  const statuses = [];
  const syncer = createSyncer({
    getState: () => state,
    save() {},
    onStatus: (s) => statuses.push(s),
    isOnline: () => true,
    client: server,
  });
  return { state, syncer, statuses };
}

const bodies = (state) => Object.values(state.entries).map((e) => e.body).sort();

test('pullSince는 마지막 동기화 시각에서 겹침 구간만큼 앞당긴다', () => {
  assert.equal(pullSince(null), null);
  assert.equal(pullSince('garbage'), null);
  const t = '2026-11-28T00:10:00.000Z';
  assert.equal(pullSince(t), new Date(Date.parse(t) - PULL_OVERLAP_MS).toISOString());
});

test('PC에서 쓴 메모가 모바일에 내려온다', async () => {
  const server = fakeServer();
  const pc = device(server);
  const mobile = device(server);
  const n = addNote(pc.state);
  addEntry(pc.state, n.id, 'PC 메모');
  await pc.syncer.run();
  await mobile.syncer.run();
  assert.deepEqual(bodies(mobile.state), ['PC 메모']);
});

test('push가 아직 커밋되기 전에 pull 해도, 다음 pull에서 놓치지 않는다', async () => {
  const server = fakeServer();
  const pc = device(server);
  const mobile = device(server);
  await mobile.syncer.run(); // 모바일 lastSync 확보

  server.autoCommit = false;
  const n = addNote(pc.state);
  addEntry(pc.state, n.id, '경합 중에 쓴 메모');
  await pc.syncer.run(); // synced_at이 찍혔지만 아직 커밋 전
  await mobile.syncer.run(); // 이 pull의 server_time은 위 synced_at보다 늦다
  assert.deepEqual(bodies(mobile.state), []);
  server.commit();

  await mobile.syncer.run();
  assert.deepEqual(bodies(mobile.state), ['경합 중에 쓴 메모']);
});

test('내 push가 실패해도 다른 기기의 메모는 받는다', async () => {
  const server = fakeServer();
  const pc = device(server);
  const mobile = device(server);
  const n = addNote(pc.state);
  addEntry(pc.state, n.id, 'PC 메모');
  await pc.syncer.run();

  const m = addNote(mobile.state);
  addEntry(mobile.state, m.id, '모바일 메모');
  server.failPush = true;
  await mobile.syncer.run();
  assert.deepEqual(bodies(mobile.state), ['PC 메모', '모바일 메모'].sort());
  assert.ok(pendingCount(mobile.state) > 0, '못 보낸 것은 보류로 남는다');
  assert.equal(mobile.statuses.at(-1), 'error');

  server.failPush = false;
  await mobile.syncer.run();
  assert.equal(pendingCount(mobile.state), 0);
  assert.equal(mobile.statuses.at(-1), 'idle');
});
