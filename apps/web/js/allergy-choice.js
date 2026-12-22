export const noAllergiesOption = '<label><input type="checkbox" name="noAllergies"> No allergies</label>';

// The organiser preview is rebuilt whenever the response list changes.
export function bindAllergyChoice(root) {
  root.addEventListener('input', ({ target }) => {
    const form = target.form;
    const none = form?.elements.noAllergies;
    if (!none) return;
    if (target === none && none.checked) {
      form.querySelectorAll('[name="allergy"], [name="r-al"]').forEach(box => {
        box.checked = false;
      });
      form.elements.otherAllergies.value = '';
    } else if (['allergy', 'r-al', 'otherAllergies'].includes(target.name)) {
      none.checked = false;
    }
  });
}
