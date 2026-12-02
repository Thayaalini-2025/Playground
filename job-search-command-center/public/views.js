// One render function per view; each feature adds its own module under views/.
const soon = el => { el.innerHTML = '<p class="meta">Coming up.</p>'; };
export { workspace } from './views/workspace.js';
export { profile } from './views/profile.js';
export { shortlist } from './views/shortlist.js';
export { review } from './views/review.js';
export { apps } from './views/apps.js';
export { learned } from './views/learned.js';
