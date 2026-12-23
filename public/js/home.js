import { ROUTINES, poseAt, moveAt } from '/js/coach.js';
import { drawCoach } from '/js/draw.js';

const canvas = document.querySelector('#home-coach');
const move = document.querySelector('#home-move');
const counts = [...document.querySelectorAll('.count-ruler li')];
const routine = ROUTINES[0];
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
let visible = false;
let beat = 0;
let previousTime = null;
let frame = null;
let currentCount = 0;

function render() {
  drawCoach(canvas, poseAt(routine, beat), { accent: '#c5f04a', beat });
  const current = moveAt(routine, beat);
  move.textContent = current.name;
  if (current.count !== currentCount) {
    counts.forEach((element, index) => {
      if (index + 1 === current.count) element.setAttribute('aria-current', 'true');
      else element.removeAttribute('aria-current');
    });
    currentCount = current.count;
  }
}

function tick(time) {
  frame = null;
  if (previousTime !== null) beat += (time - previousTime) * routine.bpm / 60000;
  previousTime = time;
  render();
  frame = requestAnimationFrame(tick);
}

function updatePlayback() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  previousTime = null;
  if (!visible || document.hidden) return;
  if (motion.matches) {
    beat = 0;
    render();
  } else {
    frame = requestAnimationFrame(tick);
  }
}

new IntersectionObserver(entries => {
  visible = entries[0].isIntersecting;
  updatePlayback();
}).observe(canvas);
document.addEventListener('visibilitychange', updatePlayback);
motion.addEventListener('change', updatePlayback);
window.addEventListener('resize', () => {
  if (visible && !document.hidden && motion.matches) render();
});
// On a phone the demo button follows the reader once the first screen is gone.
const stickyDemo = document.querySelector('.sticky-demo');
new IntersectionObserver(([entry]) => stickyDemo.classList.toggle('shown', !entry.isIntersecting))
  .observe(document.querySelector('.hero-actions'));
