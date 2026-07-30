/**
 * Infer a realistic input value for a field from its metadata (keyboardType,
 * secureTextEntry) and its testID/placeholder name. This is what makes
 * generated tests feel domain-appropriate instead of always typing "email".
 *
 * Precedence: explicit RN props (keyboardType/secure) > name hints > default.
 */
function inferValue(interaction) {
  const meta = interaction.meta || {};
  const name = `${interaction.target || ''} ${meta.placeholder || ''}`.toLowerCase();
  const kb = (meta.keyboardType || '').toLowerCase();

  // 1. Explicit RN signals win.
  if (meta.secure) return 'Passw0rd!';
  if (kb.includes('email') || /email|e-mail/.test(name)) return 'user@example.com';
  if (kb.includes('phone') || /phone|mobile|tel/.test(name)) return '5551234567';
  if (kb.includes('numeric') || kb.includes('number') || kb.includes('decimal')) {
    return /price|amount|cost|total/.test(name) ? '19.99' : '42';
  }
  if (kb.includes('url') || /url|website|link/.test(name)) return 'https://example.com';

  // 2. Name hints when keyboardType is absent.
  if (/password|passcode|pin/.test(name)) return 'Passw0rd!';
  if (/search|query|filter/.test(name)) return 'test query';
  if (/zip|postal/.test(name)) return '75070';
  if (/quantity|qty|count/.test(name)) return '3';
  if (/first.?name|last.?name|full.?name|username|\bname\b/.test(name)) return 'Test User';
  if (/city/.test(name)) return 'McKinney';
  if (/date|dob|birthday/.test(name)) return '2000-01-01';
  if (/code|otp|token/.test(name)) return '123456';

  // 3. Fallback.
  return 'sample text';
}

module.exports = { inferValue };
