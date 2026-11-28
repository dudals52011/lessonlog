// Supabase RPC 호출과 동기화 루프
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { mergeRemote, pendingPayload, clearPending, pendingCount } from './core/model.js';
import { rawCode } from './core/code.js';

export class SyncError extends Error {
  constructor(message, { offline = false, notFound = false } = {}) {
    super(message);
    this.offline = offline;
    this.notFound = notFound;
  }
}

async function rpc(fn, params) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
  } catch (err) {
    throw new SyncError('네트워크 오류', { offline: true });
  }
  if (!res.ok) {
    let msg = `서버 오류 (${res.status})`;
    let notFound = false;
    try {
      const j = await res.json();
      if (j?.message) msg = j.message;
      notFound = /workspace not found/i.test(msg);
    } catch {
      /* ignore */
    }
    throw new SyncError(msg, { notFound });
  }
  return res.json();
}

export const api = {
  createWorkspace: (code) => rpc('ws_create', { p_code: rawCode(code) }),
  workspaceExists: (code) => rpc('ws_exists', { p_code: rawCode(code) }),
  push: (code, payload) => rpc('sync_push', { p_code: rawCode(code), p_notes: payload.notes, p_entries: payload.entries }),
  pull: (code, since) => rpc('sync_pull', { p_code: rawCode(code), p_since: since }),
};

/**
 * pull 기준 시각을 조금 앞당긴다. 서버는 synced_at을 트랜잭션 시작 시각으로 찍으므로,
 * 다른 기기의 push가 커밋되기 직전에 pull 하면 그 행은 이미 지난 시각으로 남아 영영 안 내려온다.
 * 겹치는 구간은 다시 받아도 mergeRemote가 LWW라 결과가 같다.
 */
export const PULL_OVERLAP_MS = 5 * 60 * 1000;

export function pullSince(lastSync, overlapMs = PULL_OVERLAP_MS) {
  if (!lastSync) return null;
  const t = Date.parse(lastSync);
  return Number.isNaN(t) ? null : new Date(t - overlapMs).toISOString();
}

/**
 * 동기화 루프. push(보류 행) → pull(since 이후) 순서.
 * push가 실패해도 pull은 한다 (보낼 것이 막혀도 받을 것은 받아야 한다).
 * onChange(state, { pulled }) 는 로컬 상태가 바뀌었을 때, onStatus(status) 는 상태 표시용.
 * status: 'idle' | 'syncing' | 'offline' | 'error'
 */
export function createSyncer({ getState, save, onChange, onStatus, isOnline = () => navigator.onLine, client = api }) {
  let running = false;
  let queued = false;
  let timer = null;
  let status = 'idle';

  function setStatus(s) {
    if (status !== s) {
      status = s;
      onStatus?.(s);
    }
  }

  async function runOnce() {
    const state = getState();
    if (!state.code) return;
    if (!isOnline()) {
      setStatus(pendingCount(state) ? 'offline' : 'idle');
      return;
    }
    setStatus('syncing');
    let pushError = null;
    const sent = pendingPayload(state);
    if (sent.notes.length || sent.entries.length) {
      try {
        await client.push(state.code, sent);
        clearPending(state, sent);
        save();
      } catch (err) {
        console.warn('sync push failed', err);
        pushError = err;
      }
    }
    try {
      const result = await client.pull(state.code, pullSince(state.lastSync));
      const changed = mergeRemote(state, result);
      state.lastSync = result.server_time;
      save();
      if (changed) onChange?.(state, { pulled: changed });
    } catch (err) {
      console.warn('sync pull failed', err);
      setStatus(err.offline ? 'offline' : 'error');
      return;
    }
    setStatus(pushError ? (pushError.offline ? 'offline' : 'error') : 'idle');
  }

  async function run() {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      await runOnce();
      while (queued) {
        queued = false;
        await runOnce();
      }
    } finally {
      running = false;
    }
  }

  /** 잦은 입력을 묶어서 보냄 */
  function schedule(delay = 800) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }

  return {
    run,
    schedule,
    get status() {
      return status;
    },
  };
}
