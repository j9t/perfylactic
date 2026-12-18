// How resources were referenced

// What browsers request for a page that names no icon
export const VIA_FAVICON = 'default favicon';

// Referenced only from CSS (`url()`), so loaded only when a rule or font is used
export function isConditional(resource) {
  return resource.referrers.length > 0 && resource.referrers.every(referrer => referrer.via.endsWith('url()'));
}

// Requested only because the page names no icon
export function isDefaultFavicon(resource) {
  return resource.referrers.length > 0 && resource.referrers.every(referrer => referrer.via === VIA_FAVICON);
}