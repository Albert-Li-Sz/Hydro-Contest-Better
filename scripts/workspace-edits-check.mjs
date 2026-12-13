// End-to-end safeguards in the plugin's workspaces. Run with UI_SMOKE=edits.
import assert from 'node:assert/strict';

async function resolver(page, base) {
    const writes = [];
    page.on('request', request => {
        if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/resolver/sessions')) writes.push(request);
    });
    await page.goto(base + '/resolver?theme=dark');
    const minutes = page.locator('[name=freezeMinutes]');
    await page.locator('[name=freezeMode]').selectOption('custom');
    await minutes.fill('1.5');
    await page.getByRole('link', { name: '前往滚榜预览' }).click();
    await page.locator('#preview-fix').waitFor();
    assert(await page.locator('#start-btn').isDisabled());
    assert(await page.locator('#preview-frame').isHidden());
    await page.locator('#preview-fix').click();
    await page.locator('[name=freezeMinutes]:focus').waitFor();
    await minutes.fill('60');
    await page.locator('[name=rehearsal]').check();
    await page.locator('a[href="#display"]').click();
    const rows = page.locator('[name=rowsPerScreen]');
    await rows.fill('12');
    await page.locator('[name=startScreen]').selectOption('scoreboard');
    assert(await page.locator('#resolver-opening').isHidden());
    await page.locator('[name=startScreen]').selectOption('splash');
    assert(await page.locator('#resolver-opening').isVisible());
    await page.locator('#start-btn:enabled').waitFor({ state: 'attached' });
    await rows.press('Enter');
    await page.locator('a[href="#playback"]').click();
    const autoplay = page.locator('[name=autoplay]');
    await autoplay.check();
    await page.locator('[name=autoplaySpeed]').fill('0');
    await autoplay.uncheck();
    assert(await page.locator('[name=autoplaySpeed]').isDisabled());
    await page.locator('a[href="#team-photos"]').click();
    await page.locator('#photo-teams tr').first().waitFor();
    const count = await page.locator('#photo-teams tr').count();
    await page.locator('#photo-search').fill('no matching team 123456789');
    assert.equal(await page.locator('#photo-teams tr').count(), 0);
    await page.locator('#photo-search').clear();
    assert.equal(await page.locator('#photo-teams tr').count(), count);
    await page.locator('#photo-missing').check();
    assert.equal(await page.locator('#photo-teams img').count(), 0);
    await page.getByRole('link', { name: '预览当前设置' }).click();
    await page.getByRole('button', { name: '开始彩排' }).waitFor();
    assert.equal(writes.length, 0);
    await page.locator('#start-btn').click();
    await page.waitForURL('**/resolver/sessions/*');
    assert.equal(writes.length, 1);
    await page.goBack();
    await page.locator('#start-btn:enabled').waitFor();
    assert.equal(await page.locator('#start-btn').innerText(), '开始彩排');
    assert.equal(await rows.inputValue(), '12');
    assert.equal(await minutes.inputValue(), '60');
    assert.equal(await page.locator('#resolver-form').getAttribute('inert'), null);
    assert.equal(writes.length, 1);
    await page.locator('a[href="#sessions"]').click();
    await page.locator('#session-list a.primary').first().waitFor();
    await page.locator('#session-list button.xc-danger').first().click();
    await page.locator('#resolver-delete-confirm[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#resolver-delete-confirm[open]').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#session-list a.primary').count(), 1);
}

async function screens(page, base) {
    await page.goto(base + '/screens#screen-countdown');
    await page.getByLabel('倒计时到').selectOption('custom');
    const time = page.locator('#screen-card-countdown input[type=datetime-local]');
    await time.clear();
    await page.locator('#fix-screen').waitFor();
    await page.locator('#screen-type').selectOption('message');
    const response = page.waitForResponse(r => r.url().endsWith('/screens') && r.request().method() === 'POST');
    await page.getByLabel('公告文字').fill('独立保存测试');
    await page.locator('#screen-card-message').getByRole('button', { name: '预览' }).click();
    await page.locator('#screen-preview[open]').waitFor();
    const result = await (await response).json();
    assert.equal(result.config.items.message.text, '独立保存测试');
    assert.notEqual(result.config.items.countdown.target, 'custom');
    await page.locator('#screen-preview button').click();
    await page.locator('#screen-card-message').getByRole('button', { name: '复制链接' }).click();
    await page.getByRole('button', { name: /已复制|请手动复制/ }).waitFor();
    const popup = page.waitForEvent('popup');
    await page.locator('#screen-card-message a[target=_blank]').click();
    const preview = await popup;
    await preview.waitForURL(url => url.pathname.includes('message'));
    await preview.close();
    await page.locator('#fix-screen').click();
    await page.locator('#screen-card-countdown input[type=datetime-local]:focus').waitFor();
    await time.fill('2030-01-01T10:15');
    await page.locator('#fix-screen').waitFor({ state: 'hidden' });
    await page.locator('#save-status').filter({ hasText: /^已保存$/ }).waitFor();
    await checkTokenDialog(page, '#reset-status');
}

async function checkTokenDialog(page, status) {
    let writes = 0;
    page.on('request', request => {
        if (request.method() === 'POST' && request.postData()?.includes('reset_token')) writes++;
    });
    await page.locator('#reset-token').click();
    await page.locator('#reset-confirm [value=confirm]').click();
    await page.locator(status).filter({ hasText: '已生成新链接' }).waitFor();
    assert.equal(writes, 1);
    // Escape must not re-use a previous confirmation.
    await page.locator('#reset-token').click();
    await page.locator('#reset-confirm[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#reset-confirm[open]').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.getElementById('reset-token').disabled === false);
    assert.equal(writes, 1);
}

async function riskActions(page, base) {
    await page.goto(base + '/live#obs');
    await checkTokenDialog(page, '#save-status');
    await page.goto(new URL('/manage/xcpcio-judges', base).href);
    const confirmations = [];
    const writes = [];
    page.on('dialog', dialog => {
        confirmations.push(dialog.message());
        return dialog.dismiss();
    });
    page.on('request', request => { if (request.method() === 'POST') writes.push(request.url()); });
    const reset = page.getByRole('button', { name: '重置密码并复制配置' });
    await reset.nth(1).waitFor();
    await reset.nth(0).click();
    await reset.nth(1).click();
    assert.equal(confirmations.length, 2);
    assert(confirmations.some(s => s.includes('现有连接')));
    assert(confirmations.some(s => s.includes('旧配置')));
    assert.deepEqual(writes, []);
}

async function settings(page, base, update) {
    await update('board', { publicAccess: false, ccsApi: false, podiumEnabled: false });
    await page.goto(base + '/xcpcio-settings#ranking');
    const field = label => page.locator('#xp-default-award-options').getByLabel(label, { exact: true });
    await field('奖杯').check();
    await field('奖杯名称').clear();
    await field('奖杯').uncheck();
    assert(await field('奖杯名称').isDisabled());
    await field('Honors').check();
    const threshold = page.locator('#xp-default-award-options .xp-honors input[type=number]').first();
    await threshold.fill('0');
    await field('Honors').uncheck();
    assert(await threshold.isDisabled());
    await page.locator('a[href="#board-awards"]').click();
    const board = page.locator('#xp-board-awards details').first();
    await board.locator('summary').click();
    const override = board.getByLabel(/单独设置.*奖项/);
    await override.check();
    await board.getByLabel('奖杯', { exact: true }).check();
    const names = board.getByLabel('奖杯名称');
    await names.clear();
    await board.locator('summary').click();
    await page.locator('a[href="#freeze"]').click();
    await page.getByRole('button', { name: '保存设置' }).click();
    await names.waitFor();
    assert(await names.evaluate(node => node === document.activeElement));
    await override.uncheck();
    assert(await names.isDisabled());
    await page.locator('a[href="#board-mode"]').click();
    await page.locator('#xp-ccpc-board').check();
    await page.locator('#xp-ccpc-reveal-value').fill('0');
    await page.locator('#xp-ccpc-board').uncheck();
    await page.locator('a[href="#special-awards"]').click();
    await page.locator('#xp-add-special').click();
    const award = page.locator('.xp-special-card').last();
    await award.getByLabel('特别奖名称').fill('测试奖项');
    await award.getByLabel('名次', { exact: true }).fill('0');
    await award.getByLabel('获奖方式').selectOption('lastAccept');
    assert(await award.getByLabel('名次', { exact: true }).isDisabled());
    await page.locator('a[href="#board-access"]').click();
    await page.locator('#xp-public-access').check();
    await page.locator('#xp-ccs-api').check();
    assert(await page.locator('#xp-ccs-url').isHidden());
    assert(await page.locator('#xp-ccs-finalize').isDisabled());
    assert(await page.locator('#xp-public-url').isHidden());
    assert.match(await page.locator('#xp-public-disabled').innerText(), /请先保存/);
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.locator('#xp-saved').waitFor();
    await page.locator('a[href="#board-access"]').click();
    await page.locator('#xp-ccs-url').waitFor();
    await page.locator('#xp-public-url').waitFor();
    assert(await page.locator('#xp-ccs-finalize').isEnabled());
}

async function drafts(page, base) {
    await page.goto(base + '/clarification-desk');
    const questions = page.locator('[data-question]');
    const reply = page.locator('#desk-reply-text');
    await questions.nth(0).click();
    await reply.fill('仅限第一支队伍');
    await page.locator('#desk-public').check();
    await page.locator('#desk-public-text').fill('公开补充');
    await questions.nth(1).click();
    assert.equal(await reply.inputValue(), '');
    assert(!(await page.locator('#desk-public').isChecked()));
    await reply.fill('第二份草稿');
    await questions.nth(0).click();
    assert.equal(await reply.inputValue(), '仅限第一支队伍');
    assert.equal(await page.locator('#desk-public-text').inputValue(), '公开补充');
    assert(await page.locator('#desk-public').isChecked());
    await questions.nth(1).click();
    assert.equal(await reply.inputValue(), '第二份草稿');
}

async function media(page, base) {
    await page.goto(base + '/live/capture#settings');
    const field = page.getByLabel('提交前 / 秒', { exact: true });
    await field.fill('37');
    await page.getByText('有未保存的录制设置', { exact: true }).waitFor();
    await page.locator('#record-tab-recordings').click();
    await field.waitFor({ state: 'hidden' });
    await page.locator('#record-tab-settings').click();
    assert.equal(await field.inputValue(), '37');
    await page.getByRole('button', { name: '保存录制设置' }).click();
    await page.getByText('录制设置已保存', { exact: true }).waitFor();
    await page.reload();
    assert.equal(await field.inputValue(), '37');
    await page.goto(base + '/reactions/manage#public');
    const publish = page.getByLabel('开启公开页');
    const previous = await publish.isChecked();
    await publish.click();
    await page.locator('#rx-tabs a[href="#workers"]').click();
    await publish.waitFor({ state: 'hidden' });
    await page.locator('#rx-tabs a[href="#public"]').click();
    await page.getByText('有未保存的公开设置').waitFor();
    assert.equal(await publish.isChecked(), !previous);
    await page.getByRole('button', { name: '保存公开设置' }).click();
    await page.getByText('已保存', { exact: true }).waitFor();
    await page.reload();
    assert.equal(await publish.isChecked(), !previous);
}

async function control(page, base, update) {
    await update('board', { medalBasis: 'ratio', medals: { gold: 10, silver: 20, bronze: 30 }, podiumEnabled: false });
    await update('capture', { enabled: true });
    const state = async () => (await page.request.get(base + '/control/data')).json();
    await page.goto(base + '/control');
    const convert = page.getByRole('button', { name: '改为固定数量' });
    await page.locator('#control-nav a[href="#rules"]').click();
    assert.equal(await page.getByLabel('冠军奖杯数量').count(), 0);
    const cancel = page.getByRole('button', { name: '取消', exact: true });
    await page.getByRole('radio', { name: 'CCPC', exact: true }).click();
    await page.locator('dialog table').getByText('冠亚季军奖杯').waitFor();
    await cancel.click();
    await page.locator('#control-nav a[href="#awards"]').click();
    await convert.waitFor();
    await convert.click();
    await cancel.click();
    const original = await state();
    assert.equal(original.board.medalBasis, 'ratio');
    await convert.click();
    await page.getByRole('button', { name: '确认转换' }).click();
    await page.getByLabel('金牌数量', { exact: true }).waitFor();
    const after = await state();
    assert.equal(after.board.medalBasis, 'count');
    assert.deepEqual(after.board.medals, original.board.medalCounts);
    await page.getByLabel('冠亚季军奖杯').check();
    await page.getByLabel('冠军奖杯数量').waitFor();
    await page.locator('#control-nav a[href="#media"]').click();
    const capture = page.getByRole('checkbox', { name: '画面采集', exact: true });
    await capture.click();
    await cancel.click();
    assert(await capture.isChecked());
    assert.equal((await state()).capture.enabled, true);
    await capture.click();
    await page.getByRole('button', { name: '确认停用' }).click();
    await page.locator('#control-status').filter({ hasText: '画面采集已停用' }).waitFor();
    assert.equal((await state()).capture.enabled, false);
}

async function operations(page, base, update) {
    await page.goto(base + '/control?phase=before');
    await page.locator('#control-nav [aria-current][href="#work"]').waitFor();
    await page.getByText('座位分配', { exact: true }).waitFor();
    await page.getByRole('button', { name: '赛中检查' }).click();
    await page.getByText('未完成评测', { exact: true }).waitFor();
    await page.getByRole('button', { name: '赛后检查' }).click();
    await page.getByText('滚榜准备', { exact: true }).waitFor();
    const category = id => page.locator('#control-nav a[href="#' + id + '"]').click();
    await category('rules');
    await page.locator('#control-reason').fill('检查并发修改');
    const field = page.getByLabel('自动解封条件', { exact: true });
    const status = page.locator('#control-status');
    const url = base + '/control?phase=before';
    await page.route(url, route => route.request().method() === 'POST'
        ? route.fulfill({ status: 503, json: { error: '模拟服务暂时不可用' } }) : route.continue(), { times: 1 });
    await field.selectOption('reviewed');
    await status.filter({ hasText: '保存失败' }).waitFor();
    assert.equal(await field.inputValue(), 'reviewed');
    await page.locator('#control-retry').click();
    await status.filter({ hasText: '已保存' }).waitFor();
    assert.equal(await field.inputValue(), 'reviewed');
    await category('history');
    await page.locator('.control-history summary').filter({ hasText: '检查并发修改' }).click();
    await page.locator('.control-diff b').filter({ hasText: '自动解封条件' }).waitFor();
    await category('rules');
    await update('board', { unfreezePolicy: 'scheduled' });
    await field.selectOption('judged');
    await status.filter({ hasText: '其他管理员已修改自动解封条件' }).waitFor();
    assert.equal(await field.inputValue(), 'judged');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#control-reload').click();
    await status.filter({ hasText: '已重新加载' }).waitFor();
    assert.equal(await field.inputValue(), 'scheduled');
    await category('results');
    const link = page.getByRole('link', { name: /CDP/ });
    const response = await page.request.get(new URL(await link.getAttribute('href'), page.url()).href);
    assert(response.ok() && response.headers()['content-type'].includes('zip'));
}

async function results(page, base) {
    await page.goto(base + '/results');
    const after = page.locator('#results-after');
    const links = page.locator('[data-results-export][href]');
    await links.first().waitFor();
    await after.selectOption('demo-manual-snapshot');
    assert.equal(await links.count(), 0);
    assert.match(await page.locator('#results-export-source').innerText(), /请先应用/);
    await after.selectOption('current');
    assert.equal(await links.count(), 3);
    const pinned = await links.evaluateAll(list => list.map(a => new URL(a.href).searchParams.get('source')));
    assert.equal(new Set(pinned).size, 1);
    assert.match(pinned[0], /\/view-/);
    await after.selectOption('demo-manual-snapshot');
    await page.getByRole('button', { name: '应用', exact: true }).click();
    await page.locator('[data-results-export][href*="source=demo-manual-snapshot"]').first().waitFor();
    assert.match(await page.locator('#results-export-source').innerText(), /示例快照/);
    for (const url of await links.evaluateAll(list => list.map(link => link.href))) {
        const response = await page.request.get(url);
        assert(response.ok());
        const cdp = url.includes('/export/cdp');
        assert(response.headers()['content-type'].includes(cdp ? 'zip' : 'csv'));
        if (cdp) assert.equal((await response.body()).readUInt32LE(), 0x04034b50);
    }
}

export async function workspaceEdits(browser, base) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    context.setDefaultTimeout(8000);
    const update = (operation, payload) => context.request.post(base + '/control', {
        data: { operation, payload: JSON.stringify(payload) }, failOnStatusCode: true,
    });
    const errors = [];
    try {
        for (const check of [resolver, screens, settings, drafts, media, results, control, operations, riskActions]) {
            const page = await context.newPage();
            page.on('pageerror', error => errors.push(check.name + ': ' + error.message));
            try {
                await check(page, base, update);
                assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
                console.log('Passed edits:', check.name);
            } catch (error) {
                errors.push(check.name + ': ' + error.stack);
            } finally {
                await page.close();
            }
        }
    } finally { await context.close(); }
    assert.equal(errors.length, 0, errors.join('\n'));
}
