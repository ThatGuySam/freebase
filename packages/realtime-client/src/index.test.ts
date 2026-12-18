import { describe, expect, it, vi } from 'vitest';
import {
  computeRefreshDelayMs,
  decodeJwtExpiryMs,
  formatRealtimeRoomName,
  getConnectedPeers,
  setLocalPresence,
  subscribeToPeers,
} from './index.js';
import type { RealtimeAwareness, RealtimePresenceUser } from './index.js';

function createJwt(payload: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>): string =>
    Buffer.from(JSON.stringify(value))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

function createMockAwareness(): {
  awareness: RealtimeAwareness;
  states: Map<number, Record<string, unknown>>;
  emitChange: () => void;
} {
  const states = new Map<number, Record<string, unknown>>();
  const listeners = new Set<() => void>();

  const awareness: RealtimeAwareness = {
    getStates: () => states,
    setLocalStateField: (field: string, value: unknown) => {
      const current = states.get(1) ?? {};
      states.set(1, { ...current, [field]: value });
    },
    on: (_event, listener) => {
      listeners.add(listener);
    },
    off: (_event, listener) => {
      listeners.delete(listener);
    },
  };

  return {
    awareness,
    states,
    emitChange: () => {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe('formatRealtimeRoomName', () => {
  it('formats table targets', () => {
    expect(
      formatRealtimeRoomName({
        type: 'table',
        table: 'posts',
        id: '42',
        column: 'body',
      }),
    ).toBe('table:posts:42:body');
  });

  it('formats file targets', () => {
    expect(
      formatRealtimeRoomName({
        type: 'file',
        id: 'a1b2c3d4',
      }),
    ).toBe('file:a1b2c3d4');
  });
});

describe('decodeJwtExpiryMs', () => {
  it('decodes the exp claim from a valid JWT', () => {
    const expSeconds = 1_800_000_000;
    const token = createJwt({ sub: 'user-1', exp: expSeconds });

    expect(decodeJwtExpiryMs(token)).toBe(expSeconds * 1000);
  });

  it('returns null for Freebase API tokens', () => {
    expect(decodeJwtExpiryMs('freebase_live_abc123def456')).toBeNull();
  });

  it('returns null for malformed tokens or tokens without exp', () => {
    expect(decodeJwtExpiryMs('')).toBeNull();
    expect(decodeJwtExpiryMs('not.a.valid-base64-$$$')).toBeNull();
    expect(decodeJwtExpiryMs('only-two.segments')).toBeNull();
    expect(decodeJwtExpiryMs(createJwt({ sub: 'user-1' }))).toBeNull();
    expect(decodeJwtExpiryMs(createJwt({ exp: 'not-a-number' }))).toBeNull();
  });
});

describe('computeRefreshDelayMs', () => {
  it('returns null when expiry is null', () => {
    expect(computeRefreshDelayMs(null, 100_000)).toBeNull();
  });

  it('schedules refresh 60 seconds before expiry by default', () => {
    const now = 1_000_000;
    const expiresAt = now + 15 * 60_000;

    expect(computeRefreshDelayMs(expiresAt, now)).toBe(14 * 60_000);
  });

  it('supports custom refresh buffer', () => {
    const now = 1_000_000;
    const expiresAt = now + 5 * 60_000;

    expect(computeRefreshDelayMs(expiresAt, now, 30_000)).toBe(270_000);
  });

  it('clamps to a 1 second minimum when nearly expired or already expired', () => {
    const now = 1_000_000;

    expect(computeRefreshDelayMs(now + 20_000, now)).toBe(1_000);
    expect(computeRefreshDelayMs(now - 10_000, now)).toBe(1_000);
  });
});

describe('awareness helpers', () => {
  it('sets local presence and reads human and AI peers', () => {
    const { awareness, states } = createMockAwareness();
    const humanUser: RealtimePresenceUser = {
      id: 'u-1',
      name: 'Eron',
      color: '#4f46e5',
      kind: 'human',
      avatarUrl: 'https://example.com/eron.png',
    };
    const aiUser: RealtimePresenceUser = {
      id: 'ai-1',
      name: 'Docs Assistant',
      color: '#10b981',
      kind: 'ai',
    };

    setLocalPresence(awareness, humanUser);
    states.set(2, { user: aiUser, cursor: { index: 12, length: 0 } });
    states.set(3, { user: { name: 'Invalid', color: '#000', kind: 'bot' } });
    states.set(4, { cursor: { index: 5 } });

    expect(getConnectedPeers(awareness)).toEqual([
      { clientId: 1, user: humanUser },
      { clientId: 2, user: aiUser, cursor: { index: 12, length: 0 } },
    ]);
  });

  it('subscribes to awareness changes and unsubscribes cleanly', () => {
    const { awareness, states, emitChange } = createMockAwareness();
    const onChange = vi.fn();

    const unsubscribe = subscribeToPeers(awareness, onChange);

    states.set(10, {
      user: { name: 'Ada', color: '#ef4444', kind: 'human' },
    });
    emitChange();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([
      {
        clientId: 10,
        user: { name: 'Ada', color: '#ef4444', kind: 'human' },
      },
    ]);

    unsubscribe();
    emitChange();

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('handles null or undefined awareness gracefully', () => {
    expect(() => {
      setLocalPresence(null, { name: 'Eron', color: '#4f46e5', kind: 'human' });
    }).not.toThrow();
    expect(getConnectedPeers(null)).toEqual([]);

    const unsubscribe = subscribeToPeers(undefined, vi.fn());
    expect(() => {
      unsubscribe();
    }).not.toThrow();
  });
});
