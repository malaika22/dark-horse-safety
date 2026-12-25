const EMAIL_IN = /[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+/;

/**
 * The handoff quote form has one free-text "CONTACT NAME & PHONE NUMBER" field: "JANE DOE C-432-555-0100" → name +
 * phone (+ an email typed there). Same rule as splitContact in scripts/v8-steps/crm.cjs.
 */
export function splitQuoteContact(raw?: string | null) {
  const v = (raw ?? '').trim();
  const email = v.match(EMAIL_IN)?.[0] ?? null;
  const rest = email ? v.replace(email, ' ') : v;
  const i = rest.search(/(\s[A-Za-z]-\s*)?[+(]?\d/);
  const name = (i < 0 ? rest : rest.slice(0, i)).replace(/[\s\-'(/:,]+$/, '').trim();
  const phone = i < 0 ? '' : rest.slice(i).trim();
  return {
    // "NA", "N/A", "NONE GIVEN": nothing typed.
    name: /[A-Za-z]/.test(name) && !/^(n\/?a|none( given)?)$/i.test(name) ? name : null,
    phone: /\d{3}/.test(phone) ? phone : null,
    email,
  };
}
