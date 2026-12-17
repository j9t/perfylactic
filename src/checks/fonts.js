// Font formats: WOFF2 is the most compact one all current browsers support

const LEGACY = {
  eot: 'EOT',
  otf: 'OpenType',
  ttf: 'TrueType',
};

export default {
  id: 'fonts',
  description: 'Fonts are served as WOFF2',
  resource(resource) {
    if (resource.kind !== 'font' || resource.error || !resource.bytes) return;
    if (resource.format === 'woff') {
      return { severity: 'notice', message: 'Served as WOFF; WOFF2 typically saves about 30%' };
    }
    if (LEGACY[resource.format]) {
      return { severity: 'warning', message: `Served as ${LEGACY[resource.format]}; WOFF2 is usually far smaller, and supported by all current browsers` };
    }
  },
};