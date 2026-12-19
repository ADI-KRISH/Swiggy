export const escapeText = v =>
  String(v ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const stages = {
  requested: ['accepted', 'Accept order'],
  accepted: ['preparing', 'Start preparation'],
  preparing: ['ready', 'Mark ready'],
};
