import { createHash } from 'node:crypto';
import type { Context } from 'hydrooj';
import { decodeTeamPhoto } from './resolver-photos';
import { ResolverError } from './resolver-data';

declare module 'hydrooj' {
    interface Collections {
        'xcpcio.resolver.openings': { _id: string; image: string };
        'xcpcio.resolver.openingFiles': { _id: string; contestKey: string; data: Buffer };
    }
}

/** A session embeds the selected file URL. Replacing the selection never rewrites a session. */
export class ResolverOpenings {
    private selections;
    private files;
    constructor(db: Context['db']) {
        this.selections = db.collection('xcpcio.resolver.openings');
        this.files = db.collection('xcpcio.resolver.openingFiles');
    }
    async url(key: string, base: string) {
        const selection = await this.selections.findOne({ _id: key });
        return selection ? base + '/opening/' + selection.image + '.jpg' : undefined;
    }
    async save(key: string, base: string, image?: string) {
        if (!image) { await this.selections.deleteOne({ _id: key }); return null; }
        const { data, mime } = decodeTeamPhoto(image);
        if (mime !== 'image/jpeg') throw new ResolverError('开场照片须使用 JPEG 格式');
        const id = createHash('sha256').update(data).digest('hex');
        await this.files.updateOne({ _id: key + '/' + id }, { $setOnInsert: { data, contestKey: key } }, { upsert: true });
        await this.selections.updateOne({ _id: key }, { $set: { image: id } }, { upsert: true });
        return base + '/opening/' + id + '.jpg';
    }
    async get(key: string, file: string) {
        const id = /^([a-f0-9]{64})\.jpg$/.exec(file)?.[1];
        return id ? this.files.findOne({ _id: key + '/' + id }) : null;
    }
    remove(key: string | RegExp) {
        return Promise.all([this.selections.deleteMany({ _id: key }), this.files.deleteMany({ contestKey: key })]);
    }
}
