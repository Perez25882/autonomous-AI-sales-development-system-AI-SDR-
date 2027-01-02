// Order matters: an opt-out anywhere wins over everything else.
const RULES = [
  ['opt_out', /\b(unsubscribe|opt[ -]?out|remove (me|us)|take (me|us) off|stop (e-?mail|contact|messag|writ|call)\w*|do(n'?t| not) (e-?mail|contact|message|write|call)|no more (e-?mails?|messages?|calls?))\b|^\s*stop[.!\s]*$/im],
  ['out_of_office', /\b(out of (the )?office|automatic reply|auto[- ]?reply|on (annual |maternity |paternity )?leave|away from (my|the) (desk|office))\b/i],
  ['not_interested', /\b(not interested|no,? thank(s| you)|no need|not (right now|at this time|looking)|we already have|we'?re (fine|happy|sorted)|please don'?t)\b/i],
  ['interested', /\b(interested|sounds (good|great|interesting)|tell me more|let'?s (talk|chat|meet)|send (me|us|it|over|the)|call me|yes,? please|go ahead|book a (call|time)|how soon)\b/i],
  ['question', /\?|\b(how much|what (is|would|are)|can you|could you|do you|which|when)\b/i],
];

/** Removes quoted earlier messages, so our own words are not classified. */
export function newestText(body) {
  const lines = body.split(/\r?\n/);
  const quote = lines.findIndex((line) => /^\s*>|^On .{5,200}wrote:\s*$|^-{2,}\s*Original Message/i.test(line));
  return (quote > 0 ? lines.slice(0, quote) : lines).join('\n').trim() || body.trim();
}

export function classifyByRules(body) {
  const text = newestText(body);
  return RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}
