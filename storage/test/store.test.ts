import { describe, expect, it } from 'vitest';
import { newProfile, type ClashProfile } from '@hmclash/clash-core';
import { MemoryProfileStore, sortNewestFirst } from '../src/index';

describe('MemoryProfileStore', () => {
  it('adds, lists, gets and removes profiles', async () => {
    const store = new MemoryProfileStore();
    const profile = newProfile('sub', 'url', 'port: 7890');
    await store.add(profile);
    expect(await store.list()).toHaveLength(1);
    expect((await store.get(profile.id))?.name).toBe('sub');
    await store.remove(profile.id);
    expect(await store.list()).toHaveLength(0);
  });

  it('tracks active profile and clears it on removal', async () => {
    const store = new MemoryProfileStore();
    const first = newProfile('a', 'url-a', '');
    const second = newProfile('b', 'url-b', '');
    await store.add(first);
    await store.add(second);
    expect(await store.getActiveId()).toBe(first.id);
    await store.setActiveId(second.id);
    expect(await store.getActiveId()).toBe(second.id);
    await store.remove(second.id);
    expect(await store.getActiveId()).toBeNull();
  });

  it('persists node selections per profile and clears them on removal', async () => {
    const store = new MemoryProfileStore();
    const profile = newProfile('sub', 'url', '');
    await store.add(profile);
    expect(await store.getSelections(profile.id)).toEqual({});
    await store.setSelection(profile.id, 'PROXY', 'hk');
    await store.setSelection(profile.id, 'SUB', 'DIRECT');
    expect(await store.getSelections(profile.id)).toEqual({ PROXY: 'hk', SUB: 'DIRECT' });
    await store.remove(profile.id);
    expect(await store.getSelections(profile.id)).toEqual({});
  });
});

describe('sortNewestFirst', () => {
  it('sorts by createdAt descending', () => {
    const a: ClashProfile = { id: 'a', name: 'a', source: '', content: '', createdAt: 1000 };
    const b: ClashProfile = { id: 'b', name: 'b', source: '', content: '', createdAt: 2000 };
    expect(sortNewestFirst([a, b])).toEqual([b, a]);
  });
});
