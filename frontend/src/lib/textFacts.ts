// Plain-text facts about a piece of copy, counted from the text itself.
export const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
export const subjects = [/\bwide\b|\bmeasures\b|\bin wide\b|\bdimensions?\b/, /\bwash|\bwipe|\bcare\b/, /\bships?\b|\bshipping\b|\bdeliver/, /\bwarranty\b|\breturns?\b/, /\bmade in\b|\bmade by\b|\bworkshop\b/, /\bseats\b|\bfits\b|\bsuits\b/];
export const subjectsCovered = (d: string) => subjects.filter((re) => re.test(d.toLowerCase())).length;
