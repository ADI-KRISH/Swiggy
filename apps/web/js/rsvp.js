import { noAllergiesOption, bindAllergyChoice } from './allergy-choice.js';
// Public RSVP page for attendees: three questions, no login. Opened from apps/web/rsvp.html?t=<token>.
import { api, detect, ApiError } from './api.js';

const root = document.getElementById('rsvp-root');
const esc = v =>
  String(v ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const token = new URLSearchParams(location.search).get('t');

function show(html) {
  root.innerHTML = html;
}

function form(info) {
  const timeOf = s => (s.time ? ` (${esc(s.time)})` : '');
  show(`<h2 style="margin-bottom:4px">${esc(info.name)}</h2>
    <p class="hint">${esc(info.date)} · three quick questions about food</p>
    <form id="f" style="margin-top:14px">
      <label>Your name <input type="text" name="name" maxlength="60" required autocomplete="name"></label>
      <fieldset><legend>What do you eat?</legend><div class="radios">${info.diets
        .map(
          (d, i) =>
            `<label><input type="radio" name="diet" value="${esc(d.id)}"${i === 0 ? ' checked' : ''}> ${esc(d.label)}</label>`,
        )
        .join('')}</div></fieldset>
      <fieldset><legend>Any allergies?</legend><div class="radios">${noAllergiesOption}${info.allergens
        .map(a => `<label><input type="checkbox" name="allergy" value="${esc(a)}"> ${esc(a)}</label>`)
        .join('')}</div></fieldset>
      <label style="display:block;margin-top:10px">Other allergies (optional)<input type="text" name="otherAllergies" maxlength="120" placeholder="e.g. corn, mustard"></label><p class="hint">Separate with commas. The organiser must confirm these with the kitchen.</p>
      <fieldset><legend>Which meals will you be at?</legend><div class="radios">${info.slots
        .map(
          s =>
            `<label><input type="checkbox" name="slot" value="${esc(s.id)}" checked> ${esc(s.label)}${timeOf(s)}</label>`,
        )
        .join('')}</div></fieldset>
      <p id="err" class="hint" role="alert" style="color:var(--bad)" hidden></p>
      <button class="btn" type="submit" style="width:100%;margin-top:14px">Send my answers</button>
    </form>`);
  const f = document.getElementById('f');
  bindAllergyChoice(f);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    const pick = name => [...f.querySelectorAll(`[name="${name}"]:checked`)].map(i => i.value);
    const body = {
      name: f.elements.name.value.trim(),
      diet: pick('diet')[0],
      allergies: pick('allergy'),
      noAllergies: f.elements.noAllergies.checked,
      otherAllergies: f.elements.otherAllergies.value,
      attend: Object.fromEntries(info.slots.map(s => [s.id, pick('slot').includes(s.id)])),
    };
    f.querySelector('button').disabled = true;
    try {
      const { ticket } = await api.post(`/api/rsvp/${encodeURIComponent(token)}/join`, body);
      location.replace('/portal.html#guest/' + ticket);
      show(
        `<p class="thanks">Thanks, ${esc(body.name)}! Your answers are in. The organiser will plan the food around them.</p>`,
      );
    } catch (err) {
      const e = document.getElementById('err');
      e.textContent = err instanceof ApiError ? err.message : 'Could not send your answers. Please try again.';
      e.hidden = false;
      f.querySelector('button').disabled = false;
    }
  });
}

(async () => {
  if (!token) return show('<p>This link is missing its code. Ask the organiser for the RSVP link again.</p>');
  if (!(await detect()))
    return show('<p>The RSVP service is not reachable right now. Please try again in a minute.</p>');
  try {
    const info = await api.get(`/api/rsvp/${encodeURIComponent(token)}`);
    if (!info.open)
      return show(`<h2>${esc(info.name)}</h2><p>Food orders are already confirmed, so answers are closed.</p>`);
    form(info);
  } catch (err) {
    show(
      `<p>${esc(err instanceof ApiError && err.status === 404 ? 'This RSVP link is not valid any more. Ask the organiser for a new one.' : 'Something went wrong. Please try again.')}</p>`,
    );
  }
})();
