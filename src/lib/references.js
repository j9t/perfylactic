// How resources were referenced

// Referenced only from CSS (`url()`), so loaded only when a rule or font is used
export function isConditional(resource) {
  return resource.referrers.length > 0 && resource.referrers.every(referrer => referrer.via.endsWith('url()'));
}