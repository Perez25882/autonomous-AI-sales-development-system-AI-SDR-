/** Kinds of problem the research service can observe, and what fixing them involves. */
export const PROBLEM_CATEGORIES = {
  mobile: 'Phone-friendly website',
  security: 'Website security',
  search_visibility: 'Search visibility',
  content: 'Website content',
  accessibility: 'Accessibility',
  performance: 'Website speed',
  maintenance: 'Website upkeep',
  lead_capture: 'Enquiry forms and contact',
  booking: 'Online booking',
  analytics: 'Visitor analytics',
};

export const INDUSTRIES = {
  restaurant: 'Restaurants and cafés',
  hotel: 'Hotels and guest houses',
  beauty: 'Hair and beauty',
  health: 'Clinics and pharmacies',
  retail: 'Shops',
  professional: 'Professional services',
  automotive: 'Automotive',
  education: 'Education',
  fitness: 'Fitness',
};

export const LEAD_STATUSES = {
  new: 'New',
  researched: 'Researched',
  qualified: 'Qualified',
  contacted: 'Contacted',
  replied: 'Replied',
  interested: 'Interested',
  proposal: 'Proposal',
  won: 'Won',
  lost: 'Lost',
  disqualified: 'Disqualified',
};

export const CHANNELS = {
  email: 'Email',
  phone: 'Phone',
  whatsapp: 'WhatsApp',
  contact_form: 'Contact form',
};

export const CONTACT_BASES = {
  published_business_contact: 'Published by the business',
  inbound_enquiry: 'They contacted me',
  existing_relationship: 'Existing relationship',
  consent: 'They agreed to be contacted',
};

export const REPLY_LABELS = {
  interested: 'Interested',
  question: 'Question',
  not_interested: 'Not interested',
  opt_out: 'Opt-out',
  out_of_office: 'Out of office',
  other: 'Other',
};

export const OUTCOMES = {
  won: 'Won',
  lost: 'Lost',
  no_response: 'No response',
  not_interested: 'Not interested',
};
