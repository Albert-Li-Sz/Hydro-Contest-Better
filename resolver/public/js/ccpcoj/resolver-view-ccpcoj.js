import { awardPageMs, medalTier } from '../playback-model.js';
import { renderDimensions, readDisplaySettings } from '../display-preferences.js';
import { ResolverCanvas } from '../render/resolver-standard.js';
import { HEIGHT, box, teamName, text, unit } from './draw.js';
import * as classic from './gen1.js';
import * as modern from './gen2.js';

const dialogMs = 300;
const podiumMs = 3600;

function podiumWinners(podium) {
  const winners = [null, null, null];
  for (const { place, name, teamIds } of podium) {
    if (!teamIds.length) continue;
    winners[place] ||= { name, teamIds: [] };
    winners[place].teamIds.push(...teamIds.filter(id => !winners[place].teamIds.includes(id)));
  }
  return winners;
}

export class ResolverViewCcpcoj extends ResolverCanvas {
  constructor(canvas, game, generation = 1) {
    super(canvas, game);
    this.generation = generation === 2 ? 2 : 1;
    this.kind = this.generation === 2 ? 'ccpcoj2' : 'ccpcoj';
    this.theme = this.generation === 2 ? modern : classic;
    this.summary = {
      title: this.title, teams: this.teamOf.size, problems: this.problems.length,
      schools: new Set(Array.from(this.teamOf.values(), team => team.organizationName).filter(Boolean)).size,
      freezeMinutes: Math.round((game.contest.freezeDurationMs || 0) / 60000),
      medals: this.options.openingMedalCounts,
    };
    this.sound = false;
    this.resize();
  }

  resize(viewport) {
    if (viewport) this.viewport = viewport;
    const measured = this.viewport?.width / this.viewport?.height * HEIGHT;
    const logicalWidth = Math.max(1080, Math.min(5760, measured || Number(this.canvas.dataset.logicalWidth) || 1920));
    const resolution = this.viewport?.resolution || this.canvas.dataset.resolution || readDisplaySettings().resolution;
    const dims = renderDimensions(logicalWidth, resolution);
    this.L = this.theme.stageLayout(logicalWidth, this.options.rowsPerScreen, this.problems.length);
    this.state.setWindowSize(this.L.count);
    if (this.canvas.width !== dims.width) this.canvas.width = dims.width;
    if (this.canvas.height !== dims.height) this.canvas.height = dims.height;
    this.markFrame();
  }

  setSound(enabled) {
    this.sound = enabled;
    if (!enabled) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    this.audio ||= new Audio();
    this.audio.resume().catch(() => {});
  }

  chime(kind) {
    if (!this.sound || this.audio?.state !== 'running') return;
    const tones = kind === 'finale' ? [392, 523, 659] : kind === 'solved' ? [440, 659] : [196];
    tones.forEach((frequency, i) => {
      const at = this.audio.currentTime + i * .072;
      const oscillator = this.audio.createOscillator();
      const gain = this.audio.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, at);
      gain.gain.exponentialRampToValueAtTime(.047, at + .014);
      gain.gain.exponentialRampToValueAtTime(.0001, at + .215);
      oscillator.connect(gain).connect(this.audio.destination);
      oscillator.start(at);
      oscillator.stop(at + .22);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    });
  }

  applyOperation(operation, options) {
    super.applyOperation(operation, options);
    if (options?.instant) return;
    if (operation.type === 'reveal') this.chime(operation.cell.status);
    else if (operation.type === 'finale') this.chime('finale');
  }

  update(dt) {
    super.update(dt);
    if (this.animationKey() !== this.frameKey) this.markFrame();
  }

  get cycle() {
    const { screen, sceneElapsed, awardPage, podium } = this.state;
    if (screen === 'teamList' && awardPage.teamIds.length > 12) return Math.floor(sceneElapsed / awardPageMs);
    if (screen === 'finale' && podium.some(entry => entry.teamIds.length)) return Math.floor(sceneElapsed / podiumMs);
    return 0;
  }

  animationKey() {
    const { screen, phase, sceneElapsed, enteringScene, positionElapsed, focus, activeReveal } = this.state;
    const waiting = focus?.problemIndex !== undefined && !activeReveal;
    const entering = enteringScene && (screen !== 'board' || phase === 'frozen') && sceneElapsed < 1100;
    const highlight = waiting ? Math.floor(positionElapsed / (this.generation === 2 ? 35 : 200)) : null;
    return !this.reduced && (entering || activeReveal && positionElapsed < 300) ? sceneElapsed
      : this.cycle + '/' + (this.reduced ? '' : highlight);
  }

  teamAwardInfo() {
    const { state } = this;
    const { teamId, awards } = state.awardPage;
    const team = this.teamOf.get(teamId);
    const medal = awards.find(award => medalTier(award));
    const primary = medal || awards[0];
    const score = state.standings.get(teamId);
    const cells = state.results[teamId];
    const firsts = cells.flatMap((cell, p) => cell?.status === 'solved' && cell.firstToSolve ? [this.problems[p]?.label] : []);
    const others = awards.filter(award => award !== primary).map(award => award.citation).filter(Boolean);
    const rank = score.rank || '★';
    return {
      team, medal: medal ? medalTier(medal) : null, title: primary?.citation || '获奖',
      others, rank, solved: score.solved, firsts: firsts.join('、'), cells, problems: this.problems,
      rows: [['单位', team?.organizationName], ['队伍', teamName(team)], ['名次', rank],
        ['首答', firsts.join('、')], ['题数', score.solved], ['奖项', others.join('、')]],
    };
  }

  render() {
    if (!this.dirty) return;
    this.dirty = false;
    const { ctx, L, state } = this;
    const { screen, phase, sceneElapsed, enteringScene, positionElapsed, focus, activeReveal, awardPage, podium } = state;
    const team = this.teamOf.get(focus?.teamId);
    const problem = this.problems[focus?.problemIndex];
    const waiting = !!problem && !activeReveal;
    const logos = team => this.teamLogo(team);
    const data = {
      rows: state.frameRows(), state, problemIndex: focus?.problemIndex, showSchool: this.options.showSchool !== false,
    };
    const fx = {
      solid: !this.reduced && waiting && Math.floor(positionElapsed / 200) % 2 === 1,
      glow: !this.reduced && activeReveal && positionElapsed < 300 ? Math.sin(Math.PI * positionElapsed / 300) : 0,
      pulse: this.reduced || !waiting ? 0 : .5 + .5 * Math.sin(positionElapsed / 260),
    };
    const cycling = this.cycle;
    this.frameKey = this.animationKey();
    ctx.setTransform(this.canvas.width / L.width, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.globalAlpha = 1;
    const { board, openingCard, awardCard, teamListCard, podiumCard } = this.theme;
    const dialog = this.reduced || !enteringScene ? 1 : unit(sceneElapsed / dialogMs);
    board(ctx, L, data, this.teamOf, this.problems, logos, fx);
    const stageName = { title: '赛后滚榜', frozen: '冻结榜单', reveal: '翻牌揭晓', finale: '滚榜结束' }[phase];
    const labels = [stageName, team?.name || team?.displayName, problem?.label,
      waiting ? '待揭晓' : problem ? activeReveal?.cell.status === 'solved' ? '通过' : '未通过' : ''];
    if (screen === 'title') {
      openingCard(ctx, L, this.summary, dialog);
      labels.push(this.title);
    } else if (phase === 'frozen' && this.generation === 2 && !this.reduced && enteringScene && sceneElapsed < 700) {
      openingCard(ctx, L, this.summary, 1, unit(sceneElapsed / 700));
    } else if (screen === 'teamAward') {
      const info = this.teamAwardInfo();
      const photo = this.awardPhoto.get(info.team?.photo);
      const logo = logos(info.team);
      const fallback = photo ? null : this.awardLogo(info.team, logo);
      if (awardCard(ctx, L, info, dialog, { photo, logo, fallback }, this.summary) && dialog > 0) this.awardPhoto.shown();
      labels.push(info.title, ...info.others);
    } else if (screen === 'teamList') {
      const entries = awardPage.teamIds.map(id => this.teamOf.get(id)).filter(Boolean);
      teamListCard(ctx, L, awardPage.award.citation, entries.map(team => ({
        title: teamName(team), detail: team.organizationName,
      })), dialog, cycling);
      const page = cycling % Math.max(1, Math.ceil(entries.length / 12));
      labels.push(awardPage.award.citation, ...entries.slice(page * 12, (page + 1) * 12).map(team => team.name));
    } else if (screen === 'finale') {
      const winners = podiumWinners(podium);
      if (winners.some(Boolean)) {
        const progress = [500, 250, 0].map(delay => this.reduced || !enteringScene ? 1 : unit((sceneElapsed - dialogMs - delay) / 450));
        podiumCard(ctx, L, winners, this.teamOf, logos, cycling, dialog, progress, this.summary);
        for (const winner of winners.filter(Boolean)) labels.push(winner.name, this.teamOf.get(winner.teamIds[cycling % winner.teamIds.length])?.name);
      } else {
        box(ctx, '#ffffff', L.width / 2 - 78, 8, 156, 38, 8);
        text(ctx, stageName, L.width / 2, 27, 148, 22, { align: 'center' });
      }
    }
    this.description(labels);
  }

  dispose() {
    super.dispose();
    this.audio?.close().catch(() => {});
  }
}
