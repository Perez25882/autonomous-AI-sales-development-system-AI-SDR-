import { PROBLEM_CATEGORIES } from './catalogue.js';

/** Hand-set starting weights. They sum to 100, so points read as percentages. */
export const DEFAULT_WEIGHTS = { fit: 20, need: 30, service: 30, confidence: 10, reach: 10 };
export const FACTORS = Object.keys(DEFAULT_WEIGHTS);

const FACTOR_NAMES = {
  fit: 'Business fit',
  need: 'Observed need',
  service: 'Ability to help',
  confidence: 'Evidence quality',
  reach: 'Reachable',
};

/** How much a problem matters: severity 0-3 scaled by how sure we are. */
const gravity = (item) => item.severity * Number(item.confidence);
const sum = (values) => values.reduce((total, value) => total + value, 0);
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * Scores a lead from recorded facts only. Deterministic: the same inputs always
 * give the same score, and each factor states its reason and its evidence.
 */
export function scoreLead({ company, owner, services, evidence, report, contacts }, weights = DEFAULT_WEIGHTS) {
  const problems = evidence.filter((item) => item.kind === 'problem');
  const enabled = services.filter((service) => service.enabled);
  const solvable = problems.filter((item) => enabled.some((service) => service.addresses.includes(item.category)));

  const industryFit = owner.target_industries.length === 0 || owner.target_industries.includes(company.industry);
  const countryFit = owner.target_countries.length === 0 || owner.target_countries.includes(company.country);
  const targeted = owner.target_industries.length + owner.target_countries.length > 0;
  const total = sum(problems.map(gravity));
  const fixable = sum(solvable.map(gravity));
  const quality = evidence.length ? sum(evidence.map((item) => Number(item.confidence))) / evidence.length : 0;
  const direct = contacts.some((contact) => contact.channel === 'email' || contact.channel === 'phone');

  const factors = {
    fit: {
      value: targeted ? (industryFit ? 0.5 : 0) + (countryFit ? 0.5 : 0) : 0.5,
      reason: targeted
        ? [[owner.target_industries, 'type of business', industryFit], [owner.target_countries, 'country', countryFit]]
          .filter(([targets]) => targets.length).map(([, name, fits]) => `The ${name} ${fits ? 'is' : 'is not'} one of your targets`).join('. ')
        : 'You have not set target industries or countries, so this is neutral',
      evidence_ids: [],
    },
    need: {
      // Eight points of gravity is roughly three serious, certain problems.
      value: Math.min(1, total / 8),
      reason: problems.length ? `${plural(problems.length, 'problem')} observed on the website` : 'No problems observed',
      evidence_ids: problems.map((item) => item.id),
    },
    service: {
      value: total ? fixable / total : 0,
      reason: !enabled.length
        ? 'You have no enabled services'
        : `${solvable.length} of ${plural(problems.length, 'problem')} can be fixed by your enabled services`,
      evidence_ids: solvable.map((item) => item.id),
    },
    confidence: {
      value: report?.status === 'complete' ? quality : report?.status === 'partial' ? quality * 0.7 : 0,
      reason:
        report && report.status !== 'failed'
          ? `Average confidence ${Math.round(quality * 100)}% from a ${report.status} report`
          : 'The website has not been read successfully',
      evidence_ids: [],
    },
    reach: {
      value: direct ? 1 : contacts.length ? 0.5 : 0,
      reason: direct ? 'An email address or phone number is recorded' : contacts.length ? 'Only an indirect contact is recorded' : 'No contact is recorded',
      evidence_ids: [],
    },
  };

  const breakdown = FACTORS.map((factor) => ({
    factor,
    name: FACTOR_NAMES[factor],
    value: Math.round(factors[factor].value * 1000) / 1000,
    weight: weights[factor],
    points: Math.round(factors[factor].value * weights[factor] * 10) / 10,
    reason: factors[factor].reason,
    evidence_ids: factors[factor].evidence_ids,
  }));
  return { score: Math.max(0, Math.min(100, Math.round(sum(breakdown.map((item) => item.points))))), breakdown };
}

/** Matches enabled services to observed problems. No evidence, no recommendation. */
export function recommendServices(services, evidence) {
  const problems = evidence.filter((item) => item.kind === 'problem');
  return services
    .filter((service) => service.enabled)
    .map((service) => {
      const matched = problems
        .filter((item) => service.addresses.includes(item.category))
        .sort((a, b) => gravity(b) - gravity(a));
      if (!matched.length) return null;
      const areas = [...new Set(matched.map((item) => PROBLEM_CATEGORIES[item.category] ?? item.category))];
      return {
        service_id: service.id,
        strength: Math.max(1, Math.min(100, Math.round((sum(matched.map(gravity)) / 8) * 100))),
        reason: `Addresses ${plural(matched.length, 'observed problem')}: ${areas.join(', ').toLowerCase()}`,
        evidence_ids: matched.map((item) => item.id),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.strength - a.strength);
}
