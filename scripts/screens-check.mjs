import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const contest = '/contest/demo';
const fixture = 'fixture=venue';
const types = ['scoreboard', 'leaders', 'first-solves', 'tiles', 'queue', 'clock', 'countdown',
    'message', 'problem-stats', 'logo-wall', 'problem-colors', 'resolver'];
const variants = {
    tiles: ['standings', 'rank', 'list'], queue: ['queue', 'teams'], countdown: ['digital', 'polar'],
    'problem-stats': ['chart', 'summary'], 'logo-wall': ['wall', 'fade', 'slide'],
};
const landscape = { width: 1920, height: 1080 };
const portrait = { width: 720, height: 1280 };
const limit = { timeout: 15_000 };

async function observe(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
        if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) errors.push(`${response.status()} ${response.url()}`);
    });
    await page.addInitScript(() => {
        window.paintedLabels = {};
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        let fixedProgram;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
            fixedProgram ??= JSON.parse(document.getElementById('screen-runtime')?.textContent || '{}').type;
            const program = document.body?.dataset.program || fixedProgram;
            if (this.canvas.id === 'screen' && program && String(text).trim()) {
                const labels = (window.paintedLabels[program] ??= new Set());
                if (labels.size < 400) labels.add(String(text));
            }
            return fillText.call(this, text, ...args);
        };
    });
    return errors;
}

async function capture(page, type, name, viewport, scale, destination) {
    try {
        await page.waitForFunction((program) => {
            const runtime = JSON.parse(document.getElementById('screen-runtime')?.textContent || '{}');
            if ((runtime.device ? document.body?.dataset.program : runtime.type) !== program) return false;
            return window.paintedLabels[program]?.size > 0
                || Boolean(document.querySelector('#screen-content:not([hidden])')?.textContent?.trim());
        }, type, limit);
        if (type === 'resolver') await page.locator('#screen[data-renderer="standard"]').waitFor(limit);
    } catch (error) {
        throw new Error(`${name} did not present any content: ${(await page.locator('body').innerText()).trim()}`, { cause: error });
    }
    const frame = await page.evaluate(async (program) => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const root = document.documentElement;
        const canvas = document.querySelector('#screen');
        return {
            width: root.clientWidth, height: root.clientHeight,
            pixels: [canvas.width, canvas.height], labels: window.paintedLabels[program]?.size || 0,
            scale: Number(getComputedStyle(root).getPropertyValue('--screen-scale').trim() || 1),
            overflow: root.scrollWidth > root.clientWidth + 1 || root.scrollHeight > root.clientHeight + 1,
        };
    }, type);
    assert.deepEqual({ width: frame.width, height: frame.height }, viewport, name);
    assert.equal(frame.scale, scale, name);
    assert.equal(frame.overflow, false, name);
    if (destination) await page.screenshot({ path: path.join(destination, `${name}.jpg`), type: 'jpeg', quality: 85 });
    return { name, ...frame };
}

async function receipt(getDevice, remote, id, key) {
    const { command } = await remote({ action: 'key', id, key });
    const deadline = Date.now() + limit.timeout;
    while (Date.now() < deadline) {
        const device = await getDevice();
        if (device?.ack?.id === command.id) {
            assert.equal(device.ack.key, key);
            assert.ok(device.ack.ok, `${key}: ${device.ack.message}`);
            return device.ack.state;
        }
        await delay(200);
    }
    throw new Error(`Screen did not acknowledge ${key}`);
}

export async function screenMatrix(browser, base, destination = process.env.UI_SCREEN_EVIDENCE) {
    if (destination) await mkdir(destination, { recursive: true });
    const host = await browser.newContext({ viewport: landscape });
    const venue = await browser.newContext({ viewport: portrait });
    const evidence = [];
    const post = async (context, route, data) => {
        const response = await context.request.post(base + route, { data });
        const packet = await response.json();
        assert.ok(response.ok(), packet.error || route);
        return packet;
    };
    try {
        const settingsPage = await host.newPage();
        await settingsPage.goto(base + `${contest}/xcpcio-settings`);
        const { settings: config } = JSON.parse(await settingsPage.locator('#xp-data').textContent());
        await settingsPage.close();
        Object.assign(config, {
            publicAccess: true, showIdentity: true, ccpcBoard: { ...config.ccpcBoard, enabled: false },
            manualBoards: [{ id: 'venue-check', name: '分会场', teamIds: ['1', '2', '3'] }],
        });
        const saved = await host.request.post(base + `${contest}/xcpcio-settings`, {
            form: { config: JSON.stringify(config) }, maxRedirects: 0,
        });
        assert.equal(saved.status(), 303, await saved.text());
        const settings = await host.newPage();
        await settings.goto(base + `${contest}/screens?${fixture}`);
        const runtime = JSON.parse(await settings.locator('#screens-runtime').textContent());
        await settings.close();
        const resolver = await post(host, `${contest}/resolver/sessions?${fixture}`, { config: JSON.stringify({
            boardId: 'all', freezeMode: 'custom', freezeAtSeconds: 4 * 3600, rehearsal: true, renderer: 'standard', startScreen: 'scoreboard',
        }) });
        const items = {
            message: { text: '省赛现场安排\n请各队确认比赛机与打印服务。' },
            resolver: { sessionId: resolver.id, variant: 'standard' },
        };
        const setProgram = () => post(host, `${contest}/screens`, { operation: 'save', config: JSON.stringify({ items }) });
        const remote = (payload) => post(host, `${contest}/screens/devices?${fixture}`, { payload: JSON.stringify(payload) });
        await setProgram();
        const { code } = await post(venue, '/xcpcio-screen/pair', {});
        const deviceName = '大屏验收投影';
        await remote({ action: 'claim', code, name: deviceName, type: 'scoreboard', boardId: 'all' });
        const getDevice = async () => {
            const response = await host.request.get(base + `${contest}/screens/devices`);
            assert.ok(response.ok());
            const { devices } = await response.json();
            return devices.find((device) => device.name === deviceName);
        };
        const { id } = await getDevice();
        const wide = await host.newPage();
        const paired = await venue.newPage();
        const errors = [...await Promise.all([observe(wide), observe(paired)])];
        await paired.route('**/xcpcio-screen/data*', (route) => {
            const url = new URL(route.request().url());
            url.searchParams.set('fixture', 'venue');
            url.searchParams.set('phase', 'frozen');
            return route.continue({ url: url.href });
        });
        await paired.goto(base + '/xcpcio-screen');
        await capture(paired, 'scoreboard', 'scoreboard-portrait-1x', portrait, 1);
        const standardZoom = await receipt(getDevice, remote, id, 'pause');
        assert.equal(standardZoom.paused, true);
        assert.ok(standardZoom.pages > 1);
        await remote({ action: 'edit', id, scale: 2 });
        await paired.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--screen-scale').trim() === '2', null, limit);
        assert.ok((await receipt(getDevice, remote, id, 'next')).pages > standardZoom.pages, '2× should fit fewer teams per page');

        for (const type of types) {
            for (const variant of variants[type] ?? ['']) {
                if (variant) {
                    items[type] = { ...items[type], variant };
                    await setProgram();
                }
                const name = variant ? `${type}-${variant}` : type;
                if (variant) {
                    const response = await host.request.get(`${base}${runtime.linkBase}/${type}/data?running=1&${fixture}`);
                    assert.ok(response.ok());
                    assert.equal((await response.json()).item.variant, variant);
                }
                await wide.goto(`${base}${runtime.linkBase}/${type}?running=1&${fixture}`);
                evidence.push(await capture(wide, type, `${name}-landscape-before-freeze`, landscape, 1, destination));
            }
            if (variants[type]) {
                items[type].variant = variants[type][0];
                await setProgram();
            }
            await wide.goto(`${base}${runtime.linkBase}/${type}?phase=frozen&${fixture}`);
            evidence.push(await capture(wide, type, `${type}-landscape-frozen`, landscape, 1, destination));
            await remote({ action: 'edit', id, type });
            evidence.push(await capture(paired, type, `${type}-portrait-frozen-2x`, portrait, 2, destination));
        }

        // Switch back without navigating so the screen must clear its previous presentation.
        await paired.evaluate(() => delete window.paintedLabels.scoreboard);
        await remote({ action: 'edit', id, type: 'scoreboard' });
        await capture(paired, 'scoreboard', 'scoreboard-return', portrait, 2);
        const paused = await receipt(getDevice, remote, id, 'pause');
        assert.equal(paused.paused, true);
        assert.ok(paused.pages > 1 && paused.page >= 1 && paused.page <= paused.pages, JSON.stringify(paused));
        const next = await receipt(getDevice, remote, id, 'next');
        assert.equal(next.page, paused.page % paused.pages + 1);
        assert.equal(next.pages, paused.pages);
        assert.equal((await receipt(getDevice, remote, id, 'prev')).page, paused.page);
        await paired.evaluate(() => delete window.paintedLabels.scoreboard);
        await remote({ action: 'edit', id, boardId: 'manual-venue-check' });
        await paired.waitForFunction(() => [...window.paintedLabels.scoreboard || []].includes('林澈'), null, limit);
        assert.equal((await receipt(getDevice, remote, id, 'pause')).pages, 1);
        await paired.reload();
        await capture(paired, 'scoreboard', 'scoreboard-reconnected', portrait, 2);
        assert.deepEqual(errors.flat(), []);
        if (destination) {
            await writeFile(path.join(destination, 'screens.json'), JSON.stringify({ evidence, remote: { paused, next } }, null, 2));
        }
        console.log(`Venue screens: ${types.length} types, ${evidence.length} screen views, pairing and remote paging`);
    } finally {
        await venue.close();
        await host.close();
    }
}
