'use strict';

const gameUrl = 'https://smashkarts.io/';
const byId = id => document.getElementById(id);
const session = byId('session');
const stage = byId('stage');
const preference = byId('start-fullscreen');
const leave = byId('leave');
let frame = null;
let loadingTimer;
let noticeTimer;

try { preference.checked = localStorage.getItem('kart-garage.fullscreen') === 'on'; } catch {}
preference.disabled = !document.fullscreenEnabled;
byId('fullscreen').disabled = !document.fullscreenEnabled;
preference.addEventListener('change', () => {
  try { localStorage.setItem('kart-garage.fullscreen', preference.checked ? 'on' : 'off'); } catch {}
});

function notify(message) {
  const notice = byId('notice');
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.hidden = false;
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 6500);
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await session.requestFullscreen();
  } catch {
    notify('Fullscreen is unavailable in this browser window.');
  }
}
document.addEventListener('fullscreenchange', () => {
  byId('fullscreen').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
});
byId('fullscreen').addEventListener('click', toggleFullscreen);

byId('play').addEventListener('click', () => {
  if (frame) return;
  byId('lobby').hidden = true;
  document.querySelector('.top').hidden = true;
  session.hidden = false;
  if (preference.checked && document.fullscreenEnabled) void toggleFullscreen();

  const game = document.createElement('iframe');
  frame = game;
  game.title = 'Smash Karts official web game';
  game.allow = 'fullscreen; autoplay; gamepad';
  game.allowFullscreen = true;
  game.referrerPolicy = 'strict-origin-when-cross-origin';
  byId('loading').hidden = false;
  const finishLoading = () => {
    if (frame !== game) return;
    clearTimeout(loadingTimer);
    byId('loading').hidden = true;
    if (!leave.open && document.activeElement === document.body) game.focus();
  };
  game.addEventListener('load', finishLoading, { once:true });
  loadingTimer = setTimeout(() => {
    finishLoading();
    notify('Still loading? You can open the official game directly in a new tab.');
  }, 15000);
  game.src = gameUrl;
  stage.append(game);
  game.focus();
});

byId('back').addEventListener('click', () => {
  leave.returnValue = 'stay';
  leave.showModal();
});
leave.addEventListener('close', () => {
  if (leave.returnValue !== 'leave') { frame?.focus(); return; }
  clearTimeout(loadingTimer);
  clearTimeout(noticeTimer);
  const oldFrame = frame;
  frame = null;
  oldFrame?.remove();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  session.hidden = true;
  byId('notice').hidden = true;
  document.querySelector('.top').hidden = false;
  byId('lobby').hidden = false;
  byId('play').focus();
});
