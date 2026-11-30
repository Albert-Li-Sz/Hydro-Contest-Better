import fs from 'node:fs';
import { expect, it } from 'vitest';
import { ResolverOpenings } from '../lib/resolver-opening';
import { usableAsset } from '../resolver/server/lib/engine.js';
import { previewDatabase } from '../preview/resolver-memory-db';

it('将开场照片按比赛保存，恢复默认后旧会话仍可读取原照片', async () => {
    const store = new ResolverOpenings(previewDatabase().db), key = 'system/demo', base = '/d/system/contest/demo/resolver';
    expect(await store.url(key, base)).toBeUndefined();
    const image = fs.readFileSync('resolver/public/assets/reaction-template/landscape-demo.jpg').toString('base64');
    const url = await store.save(key, base, image);
    expect(usableAsset(url)).toBe(url);
    const filename = url!.split('/').pop()!;
    expect(await store.url(key, base)).toBe(url);
    await expect(store.save(key, base, 'invalid')).rejects.toThrow();
    await store.save(key, base);
    expect(await store.url(key, base)).toBeUndefined();
    expect(await store.get(key, filename)).toBeTruthy();
    expect(await store.get('other/demo', filename)).toBeNull();
    await store.remove(key);
    expect(await store.get(key, filename)).toBeNull();
});
