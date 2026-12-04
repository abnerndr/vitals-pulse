import { describe, expect, it } from 'vitest';
import { pagespeedReportUrl } from '../src/pagespeed-url.js';

describe('pagespeedReportUrl', () => {
  it('builds a mobile and a desktop PageSpeed analysis link', () => {
    expect(pagespeedReportUrl('https://example.com/path', 'MOBILE')).toBe(
      'https://pagespeed.web.dev/analysis?url=https%3A%2F%2Fexample.com%2Fpath&form_factor=mobile',
    );
    expect(pagespeedReportUrl('https://example.com/', 'DESKTOP')).toBe(
      'https://pagespeed.web.dev/analysis?url=https%3A%2F%2Fexample.com%2F&form_factor=desktop',
    );
  });

  it('rejects anything that is not an http(s) URL', () => {
    expect(pagespeedReportUrl('javascript:alert(1)', 'MOBILE')).toBeNull();
    expect(pagespeedReportUrl('not a url', 'DESKTOP')).toBeNull();
    expect(pagespeedReportUrl('   ', 'MOBILE')).toBeNull();
  });
});
