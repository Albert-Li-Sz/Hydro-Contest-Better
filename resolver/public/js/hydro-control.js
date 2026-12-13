// Quick settings save through their owning modules. The recording editor shares its explicit save
// action with the capture page so staff can review both sources and their combined bandwidth.
import { checks, historyPanel, stageOf } from './hydro-control-review.js';
import { venueClock } from './venue-time.js';
import { listTable } from './hydro-workspace-table.js';
import { helpTip } from './hydro-ui.js';
import { setupSidebar } from './hydro-sidebar.js';
import { mountRecordingSettings } from './hydro-recordings.js';
import { $, el, formatTime, get, notify, openDialog, post, runtime } from './hydro-manage-common.js';

const status = $('control-status');
const focusLabel = node => node?.getAttribute('aria-label') || node?.closest('label')?.textContent;
const root = $('manage-root');
const nav = $('control-nav');
const positionSidebar = setupSidebar(nav);
const recording = $('control-recording');
let recordingMounted = false;
recording.addEventListener('xcpcio-recording-saved', event => {
    if (event.detail && data.versions.capture) data.versions.capture.recording = event.detail;
});
const phases = { before: ['未开始', ''], running: ['进行中', 'manage-tag--ok'], frozen: ['封榜中', 'manage-tag--warn'], sealed: ['已结束 · 封榜中', 'manage-tag--warn'], ended: ['已结束', ''] };
let data = null;

const retry = $('control-retry'), reload = $('control-reload');
const savebar = $('control-savebar');
let failed = null, saving = false, loading = 0;
$('control-back').href = runtime.base.split('?')[0].replace(/\/control$/, '');

async function load(message = '') {
    const request = ++loading;
    try {
        const state = await get();
        if (request !== loading) return;
        data = state;
        failed = null;
        root.inert = false;
        retry.hidden = reload.hidden = true;
        notify(status, message);
        render();
    } catch (error) {
        if (request !== loading) return;
        savebar.hidden = reload.hidden = false;
        notify(status, (message ? message + '，但刷新失败。' : '加载失败。') + error.message, true);
    }
}

async function save(operation, payload, message = '已保存') {
    if (saving || failed) return;
    ++loading;
    const previous = focusLabel(document.activeElement);
    saving = root.inert = true;
    root.setAttribute('aria-busy', 'true');
    retry.hidden = reload.hidden = true;
    savebar.hidden = false;
    notify(status, '保存中…');
    try {
        await post(operation, { ...payload, _versions: data.versions });
        await load(message);
    } catch (error) {
        failed = { operation, payload, message };
        retry.hidden = reload.hidden = false;
        notify(status, '保存失败，输入已保留。' + error.message, true);
    } finally {
        saving = false;
        root.inert = !!failed;
        root.removeAttribute('aria-busy');
        if (failed) retry.focus({ preventScroll: true });
        else if (previous && document.activeElement === document.body) {
            [...root.querySelectorAll('input, select')].find(node => focusLabel(node) === previous)?.focus({ preventScroll: true });
        }
    }
}
retry.onclick = () => {
    if (!failed) return;
    const { operation, payload, message } = failed;
    failed = null;
    save(operation, payload, message);
};
reload.onclick = () => {
    if (!failed || confirm('重新加载会丢弃本次未保存的输入，确认继续？')) load('已重新加载');
};
addEventListener('beforeunload', event => { if (failed || saving) event.preventDefault(); });

const check = (text, checked, onchange, attrs = {}) => {
    const box = el('input', { type: 'checkbox', checked, ...attrs });
    box.indeterminate = checked === null;
    box.addEventListener('change', () => onchange(box.checked, box));
    return el('label', { class: 'control-check' }, box, el('span', { text }));
};
const choose = (label, value, options, onchange, attrs = {}) => {
    const select = el('select', { class: 'select', 'aria-label': label, ...attrs }, ...options.map(([key, text]) => new Option(text, key, false, key === value)));
    select.addEventListener('change', () => onchange(select.value));
    return el('label', { class: 'control-field' }, label, select);
};
const number = (label, value, onchange, attrs = {}) => {
    const input = el('input', { class: 'textbox', type: 'number', step: 1, min: 0, value, 'aria-label': label, ...attrs });
    input.addEventListener('change', () => { if (input.checkValidity()) onchange(input.value === '' && attrs.placeholder ? null : Number(input.value)); else input.reportValidity(); });
    return el('label', { class: 'control-field control-field--short' }, label, input);
};
const link = (label, href) => href ? el('a', { class: 'button', href, text: label }) : null;
const related = (...links) => links.some(Boolean) ? el('footer', { class: 'section__footer control-links' }, ...links) : null;
function group(title, ...children) {
    const footer = children.at(-1)?.tagName === 'FOOTER' ? children.pop() : null;
    const fields = children.filter(Boolean);
    if (!fields.length && !footer) return null;
    return el('section', { class: 'section visible' },
        el('div', { class: 'section__header' }, el('h2', { class: 'section__title', text: title })),
        fields.length ? el('div', { class: 'section__body' }, ...fields) : null, footer);
}
const row = (...children) => el('div', { class: 'control-row' }, ...children);

function presetBar() {
    const bar = el('div', { class: 'manage-tabs', role: 'radiogroup', 'aria-label': '赛制' });
    for (const preset of data.presets) {
        bar.append(el('button', {
            type: 'button', class: data.preset === preset.id ? 'button primary' : 'button', role: 'radio', 'aria-checked': data.preset === preset.id ? 'true' : 'false', 'data-active': data.preset === preset.id ? '' : undefined,
            text: preset.name, onclick: () => {
                if (data.preset === preset.id) return;
                openDialog({ title: `改用 ${preset.name} 赛制`, confirm: '改用',
                    body: [el('p', { text: '确认后同时更新榜单与气球设置。奖牌名额、分榜和公开设置保持不变。' }),
                        listTable(['设置', '当前', '改用后'], preset.changes.map(({ label, before, after }) => [label, before, after]), '设置相同')],
                    submit: () => save('preset', { id: preset.id }, '已改用 ' + preset.name + ' 赛制') });
            },
        }));
    }
    return bar;
}

const sameDay = (a, b) => new Date(a).toLocaleDateString('zh-CN', { timeZone: runtime.timeZone }) === new Date(b).toLocaleDateString('zh-CN', { timeZone: runtime.timeZone });
const clock = venueClock(runtime.timeZone, {});
const datedClock = venueClock(runtime.timeZone, { month: 'numeric', day: 'numeric' });
const shortTime = (value, withDate) => withDate ? datedClock(value) : clock(value);

function contestBlock() {
    const { contest } = data;
    const [phase, tone] = phases[contest.phase];
    const unlock = contest.phase === 'sealed' ? el('button', { class: 'button primary', type: 'button', text: '解除封榜', onclick: () => openDialog({
        title: '解除封榜', confirm: '解除封榜',
        body: [el('p', { text: '所有观众立即看到最终榜单，公开的选手屏幕和暂缓的气球随之放行。' })],
        submit: () => save('unlock', {}, '已解除封榜'),
    }) }) : null;
    return el('div', { class: 'control-status' },
        el('span', { class: `problem__tag-item manage-tag ${tone}`, text: phase }),
        el('span', { title: formatTime(contest.beginAt) + ' – ' + formatTime(contest.endAt),
            text: shortTime(contest.beginAt, true) + ' – ' + shortTime(contest.endAt, !sameDay(contest.beginAt, contest.endAt)) }),
        contest.lockAt ? el('span', { class: 'resolver-muted', title: formatTime(contest.lockAt), text: '封榜 ' + shortTime(contest.lockAt, !sameDay(contest.beginAt, contest.lockAt)) }) : null,
        contest.lockAt && !contest.unlocked && data.board.autoUnfreezeMinutes != null ? el('span', {
            text: (data.board.unfreezePolicy === 'scheduled' ? '定时解封 ' : '开始检查解封条件 ') + shortTime(new Date(contest.endAt).getTime() + data.board.autoUnfreezeMinutes * 60_000, false),
            title: formatTime(new Date(contest.endAt).getTime() + data.board.autoUnfreezeMinutes * 60_000),
        }) : null,
        unlock);
}


function medalEditor(board) {
    const tiers = [['gold', '金牌'], ['silver', '银牌'], ['bronze', '铜牌']];
    if (board.medalBasis === 'count') {
        return row(...tiers.map(([key, name]) => number(name + '数量', board.medalCounts[key],
            (value) => save('board', { medals: { [key]: value } }), { required: true, max: 100000 })));
    }
    const basis = board.medalBasis === 'ratio' ? '按比例' : '按金牌倍数';
    const counts = tiers.map(([key, label]) => label + ' ' + board.medalCounts[key]).join('、');
    return row(el('span', { text: '当前' + basis + '折算为' + counts }),
        el('button', { class: 'button', type: 'button', text: '改为固定数量', onclick: () => openDialog({
            title: '改为固定数量', confirm: '确认转换',
            body: [el('p', { text: '将三档名额固定为' + counts + '。此后名额不会随参赛队伍数或成绩变化。' })],
            submit: () => save('board', { medalBasis: 'count', medals: board.medalCounts }, '奖牌名额已改为固定数量'),
        }) }));
}

function rules({ board, links, fields }) {
    return [
        group('赛制与同分规则', presetBar(),
            row(choose(fields.tieBreak.label, board.tieBreak, fields.tieBreak.options, value => save('board', { tieBreak: value })),
                helpTip('同分计分', fields.tieBreak.hint)),
            row(check('封榜前隐藏题号', board.ccpcBoard.enabled, (enabled) => save('board', { ccpcBoard: { enabled } })),
                check(fields.ignoreAfterAccept.label, board.ignoreAfterAccept, (value) => save('board', { ignoreAfterAccept: value })), helpTip('忽略提交', fields.ignoreAfterAccept.hint)),
            board.ccpcBoard.enabled ? row(number('过题达到', board.ccpcBoard.reveal, (reveal) => save('board', { ccpcBoard: { reveal } }),
                { min: 1, max: board.ccpcBoard.revealBasis === 'percent' ? 100 : 100000 }),
                choose('单位', board.ccpcBoard.revealBasis, [['count', '队'], ['percent', '% 队伍'], ['min', '队或比例，取较小']],
                    (value) => save('board', { ccpcBoard: { revealBasis: value, reveal: value === 'percent' ? 20 : 50 } })),
                board.ccpcBoard.revealBasis === 'min' ? number('比例 %', board.ccpcBoard.revealPercent ?? 20,
                    (revealPercent) => save('board', { ccpcBoard: { revealPercent } }), { min: 1, max: 100 }) : null,
                el('span', { class: 'resolver-muted', text: '显示题号' })) : null,
            related(link('完整榜单规则', links.settings + '#ranking'), link('题号显示规则', links.settings + '#board-mode'))),
        group('封榜与解封',
            number(fields.autoUnfreezeMinutes.label, board.autoUnfreezeMinutes ?? '', (v) => save('board', { autoUnfreezeMinutes: v }),
                { placeholder: '留空关闭', min: 0 }),
            el('p', { class: 'help-text', text: fields.autoUnfreezeMinutes.hint }),
            choose(fields.unfreezePolicy.label, board.unfreezePolicy, fields.unfreezePolicy.options, value => save('board', { unfreezePolicy: value })),
            el('p', { class: 'help-text', text: fields.unfreezePolicy.hint }),
            related(link('封榜与解封设置', links.settings + '#freeze'))),
    ];
}

function awards({ board, links, fields }) {
    const trophiesShared = board.podiumTie === 'shared';
    const tiesMixed = board.medalSameScore !== trophiesShared;
    return [
        group('奖牌与奖杯',
            medalEditor(board),
            row(check('冠亚季军奖杯', board.podiumEnabled, (value) => save('board', { podiumEnabled: value }))),
            board.podiumEnabled ? row(...board.podiumNames.map((name, index) => number(name + '奖杯数量', board.podiumCounts[index], (value) =>
                save('board', { podiumCounts: board.podiumCounts.map((count, i) => i === index ? value : count) }),
                { required: true, max: 100000 }))) : null,
            row(check('并列同奖', tiesMixed ? null : trophiesShared,
                (value) => save('board', { medalSameScore: value, podiumTie: value ? 'shared' : 'lastAccept' }),
                { 'aria-describedby': tiesMixed ? 'control-award-ties' : null }),
                check(fields.firstSolve.label, board.firstSolve, (value) => save('board', { firstSolve: value })),
                check(fields.unofficialFirstSolve.label, board.unofficialFirstSolve, (value) => save('board', { unofficialFirstSolve: value }), { disabled: !board.firstSolve })),
            tiesMixed ? el('p', { class: 'help-text', id: 'control-award-ties', text: board.medalSameScore
                ? '当前奖牌并列同奖，奖杯优先给最后一题通过较早的队伍。勾选可让两者均并列同奖。'
                : '当前奖牌按名额颁发，奖杯并列同奖。勾选可让两者均并列同奖。' }) : null,
            related(link('奖牌与奖杯规则', links.settings + '#ranking'), link('各榜奖项', links.settings + '#board-awards'), link('特别奖', links.settings + '#special-awards'))),
        group('分榜', row(check(fields.schoolBoards.label, board.schoolBoards, (v) => save('board', { schoolBoards: v })),
            check(fields.participationBoards.label, board.participationBoards, (v) => save('board', { participationBoards: v }))),
            related(link('编辑手动分榜', links.settings + '#manual-boards'))),
    ];
}

function access({ board, capture, links, reactions, fields }) {
    return [
        group('榜单与接口', ...['publicAccess', 'showIdentity', 'ccsApi'].map(key =>
            row(check(fields[key].label, board[key], value => save('board', { [key]: value })), helpTip(fields[key].label, fields[key].hint))),
            related(link('公开榜单地址', links.publicBoard), link('访问地址与最终结果', links.settings + '#board-access'))),
        capture || reactions ? group('画面与视频',
            capture ? row(check('比赛中公开选手屏幕', capture.screenDuringContest, (v) => save('capture', { screenDuringContest: v }), { disabled: !capture.enabled }),
                helpTip('公开选手屏幕', '启用后，导播可在比赛期间播出选手屏幕。')) : null,
            reactions ? row(check('公开反应视频', reactions.publicEnabled, (enabled) => save('reactions', { enabled }))) : null,
            reactions ? related(link('视频公开与下载权限', links.reactions + '#public')) : null) : null,
    ];
}

function venue({ balloons, contest, links }) {
    return [
        group('气球与小票',
            row(check('气球配送', balloons.enabled, (enabled) => save('balloons', { enabled })),
                check('小票', balloons.tickets, (enabled) => save('balloons', { tickets: { enabled } }), { disabled: !balloons.enabled }),
                check('每队各自配色', balloons.teamColors, (teamColors) => save('balloons', { teamColors }), { disabled: !balloons.enabled })),
            row(choose('一血气球', balloons.first.style, [['problem', '题目颜色，标记一血'], ['uniform', '统一的一血气球'], ['sequence', '统一，按全场顺序编号']],
                (style) => save('balloons', { first: { style } }), { disabled: !balloons.enabled }),
                choose('封榜后的气球', balloons.afterFreeze, [['hold', '解除封榜后发放'], ['continue', '继续发放'], ['encourage', '只给气球较少的队伍']], (afterFreeze) => save('balloons', { afterFreeze })),
                balloons.afterFreeze === 'encourage' ? number('不足几个时继续发', balloons.encourageCount ?? 3, (encourageCount) => save('balloons', { encourageCount }), { min: 1, max: 20 }) : null),
            related(link('气球颜色与小票分单', links.balloons + '#settings'))),
        group('选手打印', row(check('允许选手打印', contest.allowPrint, (allowPrint) => save('print', { allowPrint }))), related(link('打印设备与队列', links.printers))),
        group('签到与座位', links.seats ? null : note('座位维护需要系统管理权限。'), related(link('机位签到与监控', links.presence), link('座位、登录与清理', links.seats))),
    ];
}

function media({ capture, reactions, links }) {
    return [
        capture ? group('屏幕与摄像头',
            row(check('画面采集', capture.enabled, (enabled, box) => {
                if (enabled) return save('capture', { enabled });
                box.checked = true;
                openDialog({
                    title: '停用画面采集', confirm: '确认停用',
                    body: [el('p', { text: '采集页立即断开，导播台和直播中的队伍画面随之停止。设备和链接保留。' })],
                    submit: () => save('capture', { enabled: false }, '画面采集已停用'),
                });
            }),
                check('摄像头', capture.webcam, (webcam) => save('capture', { webcam }), { disabled: !capture.enabled })),
            related(link('采集设备与网络', links.capture + '#network'), link('试录与压力测试', links.capture + '#tests'))) : null,
        reactions ? group('反应视频', related(link('视频版式', links.reactions + '#layouts'), link('媒体机连接', links.reactions + '#workers'))) : null,
        group('直播与录像', related(link('直播导播与 OBS', links.live), link('录像回看', capture && links.capture + '#recordings'),
            link('录制与存储', capture && '#recording'))),
    ];
}

const note = text => el('p', { class: 'help-text', text });
function work(state) {
    const { links, contest } = state;
    const stage = stageOf(contest.phase);
    const actions = [
        () => [link('编辑比赛', links.edit), link('赛制与计分', '#rules'), link('机位签到', links.presence), link('观众视角', links.audience)],
        () => [link('评测监控', links.monitor), link('答疑与公告', links.desk), link('气球配送', links.balloons + '#deliver'), link('大屏管理', '#screens')],
        () => [link('裁判操作', links.jury), link('成绩快照与导出', links.results), link('奖项核对', '#awards'), link('滚榜预演与播放', links.resolver)],
    ];
    return [
        group(['赛前准备', '赛中常用操作', '赛后常用操作'][stage], related(...actions[stage]())),
        group('赛事检查', checks(state, () => load())),
        group('比赛视图', related(link('赛况总览', links.overview), link('比赛榜单', links.board), link('观众视角', stage && links.audience),
            link('选手视角', links.perspective), link('编辑比赛', stage && links.edit))),
    ];
}

function jury({ links, canVerdict }) {
    return [
        group('答疑与判定', !canVerdict ? note('人工改判需要相应裁判权限。') : null,
            related(link('答疑与公告', links.desk), link('答疑分工与封榜提醒', links.desk + '#settings'),
                link('暂缓公布', links.jury + '#holds'), link('人工改判', canVerdict && links.jury + '#verdicts'))),
        group('评测监控', related(link('评测队列与监控', links.monitor), link('评测机与调度', links.judges))),
    ];
}
function screens({ links }) {
    return [
        group('大屏设备', note('在设备列表中查看在线状态、当前画面和投屏反馈。'),
            related(link('设备与投屏状态', links.screens + '#screen-devices'), link('打开配对页', '/xcpcio-screen'))),
        group('画面与链接', related(link('大屏画面与链接', links.screens), link('现场通知', links.screens + '#screen-message'),
            link('倒计时', links.screens + '#screen-countdown'), link('滚榜画面', links.screens + '#screen-resolver'))),
    ];
}
function results({ links }) {
    return [
        group('成绩快照与导出', note('按当前全部队伍直接下载，或在成绩页选择分榜和历史快照。CDP 包含封榜后的真实判定，请勿公开。'),
            related(link('保存快照', links.results + '#snapshot'), link('成绩比较与 CSV', links.results + '#standings'),
                link('下载 CDP 滚榜包（ZIP）', links.results + '/export/cdp?source=current&board=all'))),
        group('颁奖与滚榜', related(link('核对奖项', '#awards'), link('特别奖', links.settings + '#special-awards'),
            link('滚榜预演与播放', links.resolver), link('滚榜画面', links.screens + '#screen-resolver'))),
    ];
}
const sections = [
    ['work', '赛事总览', work], ['rules', '赛制与计分', rules], ['awards', '榜单与奖项', awards], ['access', '公开与访问', access],
    ['venue', '现场服务', venue], ['jury', '裁判工作', jury], ['media', '直播与录制', media], ['recording', '录制与存储'],
    ['screens', '大屏管理', screens], ['results', '成绩与颁奖', results],
    ['history', '操作记录', ({ links }) => [group('操作记录', historyPanel(), related(link('裁判操作记录', links.jury + '#log')))]],
];
function render() {
    if (!data) return;
    const available = sections.filter(([key]) => key === 'recording' ? data.links.capture : key !== 'media' || data.links.live || data.reactions || data.links.capture);
    const [key, , content] = available.find(([id]) => '#' + id === location.hash) || available[0];
    const previous = nav.querySelector('[aria-current]');
    if (!nav.childElementCount) {
        nav.replaceChildren(...available.map(([id, label]) => el('li', { class: 'menu__item' },
            el('a', { class: 'menu__link', href: '#' + id, text: label }))));
    }
    for (const a of nav.querySelectorAll('a')) {
        a.classList.toggle('active', a.hash === '#' + key);
        if (a.hash === '#' + key) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
    }
    $('control-phase').replaceChildren(contestBlock());
    const quick = ['rules', 'awards', 'access', 'venue', 'media'].includes(key);
    $('control-save-hint').hidden = !quick;
    savebar.hidden = !quick && status.hidden;
    root.hidden = key === 'recording';
    recording.hidden = !root.hidden;
    if (root.hidden) {
        if (!recordingMounted) {
            recordingMounted = true;
            mountRecordingSettings(recording.firstElementChild, data.links.capture);
        }
    } else {
        root.replaceChildren(...content(data).filter(Boolean));
    }
    const current = nav.querySelector('[aria-current]');
    if (previous !== current) positionSidebar(current, root.hidden ? recording : root);
}

addEventListener('hashchange', () => {
    if (failed || saving) {
        const active = nav.querySelector('[aria-current]');
        if (active) history.replaceState(null, '', active.href);
        if (failed) retry.focus();
        return;
    }
    notify(status, '');
    render();
});
load();
