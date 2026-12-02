import { createUserSchema } from '@vitalspulse/shared';
import { describe, expect, it } from 'vitest';
import { generateStrongPassword } from './password';

describe('generateStrongPassword', () => {
  it('has the requested length (clamped to 12..64)', () => {
    expect(generateStrongPassword()).toHaveLength(16);
    expect(generateStrongPassword(24)).toHaveLength(24);
    expect(generateStrongPassword(4)).toHaveLength(12);
    expect(generateStrongPassword(500)).toHaveLength(64);
  });

  it('always mixes lower, upper, digit and symbol', () => {
    for (let i = 0; i < 200; i++) {
      const pw = generateStrongPassword();
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[0-9]/);
      expect(pw).toMatch(/[^A-Za-z0-9]/);
    }
  });

  it('is accepted by the shared password rule and is not repeated', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const pw = generateStrongPassword();
      const parsed = createUserSchema.safeParse({ name: 'Ana', email: 'a@b.co', password: pw });
      expect(parsed.success).toBe(true);
      seen.add(pw);
    }
    expect(seen.size).toBe(50);
  });
});
