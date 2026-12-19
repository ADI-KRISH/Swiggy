import { api } from './api.js';
const $ = id => document.getElementById(id);
export function advisor(get) {
  let owner,
    history = [],
    pending = false;
  const pane = $('chat');
  const log = $('conversation');
  function append(text, kind) {
    const p = document.createElement('p');
    p.className = kind;
    p.textContent = text;
    log.append(p);
    log.scrollTop = log.scrollHeight;
    return p;
  }
  function reset() {
    owner = get().state;
    history = [];
    log.replaceChildren();
    append('Ask about your current meal plan. Answers are suggestions. Use Plan to review and apply changes.', 'intro');
  }
  $('ask').onclick = () => {
    if (owner !== get().state) reset();
    pane.hidden = !pane.hidden;
    $('ask').setAttribute('aria-expanded', String(!pane.hidden));
    if (!pane.hidden) {
      $('question').value = $('brief').value;
      $('question').focus();
    }
  };
  $('clear-chat').onclick = reset;
  $('chat-form').onsubmit = async ev => {
    ev.preventDefault();
    const { state, plan } = get();
    const e = state.event;
    const question = $('question').value.trim();
    if (!question || pending) return;
    if (!e.id) {
      append('Choose Try the demo or sign in to use local chat.', 'intro');
      return;
    }
    const context = JSON.stringify({
      type: e.type,
      invited: e.headcount,
      turnoutPercent: e.turnoutPct,
      budget: e.budget,
      baseCost: plan.totals.total,
      budgetBalance: e.budget - plan.totals.total,
      plannedMeals: plan.totals.meals,
      slots: e.slots,
      spareMeals: plan.surplus.meals,
      rsvps: state.responses.length,
      confirmed: !!state.confirmed,
      possibleSavings: plan.savings.slice(0, 3).map(x => ({ from: x.from, to: x.to, save: x.save })),
    });
    pending = true;
    $('send').disabled = true;
    $('question').value = '';
    append(question, 'mine');
    const reply = append('Thinking locally…', 'reply');
    try {
      const result = await api.post('/api/copilot', { question, context, history: history.slice(-3) });
      if (!reply.isConnected || get().state !== state) return;
      history.push({ question, answer: result.answer });
      reply.textContent = result.answer;
      $('model-name').textContent = 'Local · ' + result.model;
    } catch (err) {
      reply.textContent = err.message;
    } finally {
      pending = false;
      $('send').disabled = false;
      log.scrollTop = log.scrollHeight;
    }
  };
  return state => {
    if (owner !== state) {
      pane.hidden = true;
      $('ask').setAttribute('aria-expanded', 'false');
      reset();
    }
  };
}
