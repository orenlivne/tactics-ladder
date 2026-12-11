// Promotion piece picker, drawn over a board container. Resolves to
// 'q' | 'r' | 'b' | 'n', or null when you tap outside (take the move back).

export const PROMO_PIECES = [['q', 'queen', 'Queen'], ['r', 'rook', 'Rook'], ['b', 'bishop', 'Bishop'], ['n', 'knight', 'Knight']];

export function pickPromotion(container, color) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'promo';
    el.innerHTML = `<div class="promo-box cg-wrap"><div class="promo-title">Promote to</div><div class="promo-row">${
      PROMO_PIECES.map(([k, role, name]) => `<button data-p="${k}" title="${name}" aria-label="${name}"><piece class="${role} ${color}"></piece></button>`).join('')
    }</div><div class="promo-hint">tap outside to take back</div></div>`;
    const done = (v) => { el.remove(); resolve(v); };
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-p]');
      if (b) done(b.dataset.p);
      else if (!e.target.closest('.promo-box')) done(null);
    });
    container.appendChild(el);
  });
}
