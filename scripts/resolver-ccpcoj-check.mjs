import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tsImport } from 'tsx/esm/api';

const timeout = { timeout: 20000 };
const contest = '/contest/demo';
const active = (page, kind) => page.locator('#screen[data-renderer="' + kind + '"]').waitFor(timeout);

export async function resolverCcpcoj(browser, base) {
    const context = await browser.newContext({ viewport: { width: 1190, height: 800 } });
    try {
        const host = await context.newPage();
        const errors = [];
        host.on('pageerror', error => errors.push(error.message));
        await host.goto(base + contest + '/resolver');
        const style = host.getByLabel('滚榜样式');
        assert.equal(await style.inputValue(), 'standard');
        await host.locator('[name=autoplay]').check();
        const speed = host.getByRole('combobox', { name: '速度', exact: true });
        await speed.waitFor(timeout);
        assert.deepEqual(await speed.locator('option').allTextContents(), ['慢', '中', '快']);
        assert.equal(await speed.inputValue(), '4');
        await speed.selectOption({ label: '快' });
        await style.selectOption('ccpcoj2');
        await host.locator('[name=freezeMode]').selectOption('custom');
        await host.locator('[name=freezeMinutes]').fill('250');
        await host.locator('#preview-screen[data-renderer="ccpcoj2"][data-act="1"]').waitFor(timeout);
        await host.locator('#preview-next').click();
        await host.locator('#preview-screen[data-act="2"]').waitFor(timeout);
        await host.locator('#start-btn').click();
        await active(host, 'ccpcoj2');
        await host.waitForFunction(() => window.ICPCResolver, null, timeout);
        await host.locator('#toast').filter({ hasText: '自动阶段使用快档' }).waitFor(timeout);
        const loaded = await host.evaluate(() => [...document.fonts]
            .filter(face => face.status === 'loaded').map(face => face.family.replaceAll('"', '')));
        for (const font of ['Resolver Inter', 'Resolver Inter Figures', 'Resolver Noto Sans SC']) {
            assert.ok(loaded.includes(font), `packaged font did not load: ${font}`);
        }
        const proof = await host.evaluate(async () => {
            const api = window.ICPCResolver;
            const url = document.querySelector('script[src$="/play.js"]').src;
            const { ResolverViewStandard } = await import(new URL('./render/resolver-standard.js', url));
            const { ResolverViewCcpcoj } = await import(new URL('./ccpcoj/resolver-view-ccpcoj.js', url));
            const { PlaybackState } = await import(new URL('./render/playback-state.js', url));
            const { rendererKind } = await import(new URL('./render/renderer.js', url));
            const { playbackSpeedOption } = await import(new URL('./playback-options.js', url));
            const { operations, game } = api;
            const moving = operations.find(({ type, fromRow, toRow }) => type === 'reveal' && toRow < fromRow)?.position;
            if (!Number.isInteger(moving)) throw new Error('Expected a team to climb after a verdict');
            const exercise = async (View, generation) => {
                const canvas = document.createElement('canvas');
                const view = new View(canvas, game, generation);
                await view.ready();
                view.seek(operations, -1);
                const acts = new Set();
                for (const operation of operations) {
                    view.applyOperation(operation);
                    const unseen = !acts.has(view.debugState().act);
                    if (unseen) {
                        view.update(16); view.render();
                        const ctx = canvas.getContext('2d');
                        const pixels = new Set();
                        for (let x = .05; x < .96; x += .08) for (let y = .05; y < .96; y += .08) {
                            pixels.add(ctx.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data.join(','));
                        }
                        if (pixels.size < 4) throw new Error(`Act ${view.debugState().act} did not paint its content`);
                        acts.add(view.debugState().act);
                    }
                }
                const final = view.debugState();
                view.seek(operations, moving - 1); view.render();
                const phases = [canvas.dataset.reveal];
                view.applyOperation(operations[moving]); view.render();
                phases.push(canvas.dataset.reveal);
                for (let frame = 0; frame < 240; frame++) {
                    view.update(16); view.render();
                    if (phases.at(-1) !== canvas.dataset.reveal) phases.push(canvas.dataset.reveal);
                }
                view.seek(operations, moving - 1); view.render();
                phases.push(canvas.dataset.reveal);
                view.dispose();
                return { acts: [...acts], phases, final };
            };
            const standard = await exercise(ResolverViewStandard);
            const classic = await exercise(ResolverViewCcpcoj, 1);
            const modern = await exercise(ResolverViewCcpcoj, 2);
            const animation = new PlaybackState(game);
            animation.seek(operations, moving - 1);
            let jumps = 0;
            for (const operation of operations.slice(moving, moving + 35)) {
                const before = new Map(animation.order.map(id => [id, animation.placeOf(id)]));
                animation.applyOperation(operation);
                for (const [id, position] of before) if (Math.abs(animation.placeOf(id) - position) > .05) jumps++;
                animation.update(16);
            }
            return { standard, classic, modern, jumps, finale: operations.at(-1).position, alias: rendererKind('3d'),
                speed: game.options.autoplaySpeed, legacySpeeds: [0.25, 3, 16].map(value => playbackSpeedOption(value).label) };
        });
        assert.equal(proof.speed, 8);
        assert.deepEqual(proof.legacySpeeds, ['慢', '中', '快']);
        for (const [kind, run] of [['standard', proof.standard], ['ccpcoj', proof.classic], ['ccpcoj2', proof.modern]]) {
            assert.equal(run.final.renderer, kind);
            assert.deepEqual(run.acts, [1, 2, 3, 4]);
            assert.deepEqual(run.phases, ['pending', 'result', 'rising', 'result', 'pending']);
            for (const field of ['order', 'standings', 'results', 'podium']) assert.deepEqual(run.final[field], proof.standard.final[field]);
        }
        assert.equal(proof.jumps, 0, 'an adjacent action interrupted a row at a different position');
        assert.equal(proof.alias, 'ccpcoj2');
        await host.getByRole('button', { name: '投到观众屏' }).click();
        const link = host.locator('#audience-link:not([hidden])'); await link.waitFor(timeout);
        const screen = await context.newPage();
        screen.on('pageerror', error => errors.push(error.message));
        await screen.goto(new URL(await link.getAttribute('href'), base).href);
        await active(screen, 'ccpcoj2');
        await host.evaluate(index => window.ICPCResolver.jumpTo(index), proof.finale);
        await screen.locator('#screen[data-act="4"]').waitFor(timeout);
        await host.locator('#btn-display').click();
        assert.equal(await host.getByLabel('机位').count(), 0);
        await host.getByLabel('音效').check();
        assert.ok(await host.evaluate(() => window.ICPCResolver.view.sound));
        const hostStyle = host.getByLabel('滚榜样式');
        const screenStyle = screen.getByLabel('滚榜样式');
        await screen.mouse.move(25, 25);
        const choices = ['standard', 'ccpcoj', 'ccpcoj2'];
        const styles = select => select.locator('option').evaluateAll(options => options.map(option => option.value));
        assert.deepEqual(await styles(hostStyle), choices);
        assert.deepEqual(await styles(screenStyle), ['', ...choices]);
        assert.ok(await host.evaluate(() => window.HydroResolver && window.HydroResolver === window.ICPCResolver));
        for (const kind of ['standard', 'ccpcoj']) {
            await hostStyle.selectOption(kind); await active(host, kind);
            await screenStyle.selectOption(kind); await active(screen, kind);
            assert.equal(await host.evaluate(() => window.ICPCResolver.index), proof.finale);
            assert.equal(Number(await screen.locator('#screen').getAttribute('data-index')), proof.finale);
        }
        await screenStyle.selectOption(''); await active(screen, 'ccpcoj2');
        const noWebGL = await context.newPage();
        await noWebGL.addInitScript(() => {
            const original = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (type, ...args) { return type.startsWith('webgl') ? null : original.call(this, type, ...args); };
        });
        await noWebGL.goto(host.url()); await active(noWebGL, 'ccpcoj2');
        await noWebGL.waitForFunction(() => window.ICPCResolver, null, timeout);
        assert.equal(await noWebGL.evaluate(() => window.ICPCResolver.index), proof.finale);
        const fallback = await context.newPage();
        await fallback.route('**/ccpcoj/resolver-view-ccpcoj.js', route => route.abort());
        await fallback.goto(host.url()); await active(fallback, 'standard');
        await fallback.waitForFunction(() => window.ICPCResolver, null, timeout);
        assert.equal(await fallback.evaluate(() => window.ICPCResolver.index), proof.finale);
        assert.deepEqual(errors, []);
        console.log(`Resolver styles: ${proof.finale + 1} operations, equal standings and awards, synchronized style changes, no WebGL required`);
    } finally { await context.close(); }
}

export async function powerPointExport(page, folder) {
    const saved = page.waitForEvent('download', timeout);
    await page.getByRole('button', { name: '导出 PowerPoint' }).click();
    const file = await saved;
    assert.ok(file.suggestedFilename().endsWith('.pptx'));
    const target = folder + '/awards.pptx'; await file.saveAs(target);
    const zip = await tsImport('../lib/ccs/zip.ts', import.meta.url);
    const entries = (zip.readZip || zip.default.readZip)(await readFile(target), { maxFiles: 3000, maxBytes: 100 * 1024 ** 2 });
    const parts = entries.filter(e => /\.xml$|\.rels$/.test(e.name)).map(e => [e.name, e.data.toString()]);
    const check = await page.evaluate(parts => {
        const result = { slides: 0, text: [], images: 0, errors: [] };
        for (const [file, body] of parts) {
            const doc = new DOMParser().parseFromString(body,'application/xml');
            if (doc.querySelector('parsererror')) result.errors.push(file);
            if (!/^ppt\/slides\/slide\d+\.xml$/.test(file)) continue;
            result.slides++;
            result.text.push(...Array.from(doc.getElementsByTagNameNS('*','t'), n => n.textContent));
            result.images += doc.getElementsByTagNameNS('*','pic').length;
        }
        return result;
    }, parts);
    assert.deepEqual(check.errors,[]);
    assert.equal(check.slides, await page.locator('#ceremony-strip .ce-thumb').count());
    assert.ok(check.text.some(t => /金奖|GOLD MEDAL/.test(t))); assert.ok(check.images > check.slides);
    assert.ok(entries.some(e => /^ppt\/media\/[a-f0-9]{12}\.png$/.test(e.name)));
    assert.ok(entries.some(e => /^ppt\/media\/background\.(png|jpeg)$/.test(e.name)));
}
