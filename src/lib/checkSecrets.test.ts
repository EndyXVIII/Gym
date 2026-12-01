import { describe, expect, it } from 'vitest';
import { findSecrets, mask } from '../../scripts/check-secrets.mjs';

// The fake secrets are built here at run time, so this file has none written out.
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase', ref: 'x', role })}.${'s'.repeat(30)}`;
const at = (...parts: string[]) => parts.join('@');

describe('check-secrets', () => {
  it('finds a key (JWT) in the code, even the public one: keys live in variables', () => {
    expect(findSecrets(`const KEY = "${jwt('anon')}";`, 'src/x.ts')).toHaveLength(1);
    expect(findSecrets(`VITE_SUPABASE_ANON_KEY=${jwt('anon')}`, '.env.example')).toHaveLength(1);
  });

  it('in the built site the public anon key is fine, the service_role key is not', () => {
    expect(findSecrets(`var k="${jwt('anon')}"`, 'dist/assets/index.js', { dist: true })).toHaveLength(0);
    const bad = findSecrets(`var k="${jwt('service_role')}"`, 'dist/assets/index.js', { dist: true });
    expect(bad).toHaveLength(1);
    expect(bad[0].rule).toContain('service_role');
    expect(findSecrets(`var k="${jwt('weird')}"`, 'dist/a.js', { dist: true })).toHaveLength(1);
  });

  it('in the built site the publishable key and the project URL are fine', () => {
    const text = `x="${'sb_publishable_'}abcdefghijkl1234";u="https://${'abcdefghijklmnopqrst'}.supabase.co"`;
    expect(findSecrets(text, 'dist/a.js', { dist: true })).toHaveLength(0);
    expect(findSecrets(text, 'src/a.ts')).toHaveLength(2);
  });

  it('finds the other kinds of secret', () => {
    expect(findSecrets(`x = "${'sb_secret_'}abcdefghijkl1234"`, 'a.ts')).toHaveLength(1);
    expect(findSecrets(`SUPABASE_SERVICE_ROLE_KEY=${'abcdefghijklmnop1234'}`, 'a.env')).toHaveLength(1);
    expect(findSecrets(`DATABASE_URL=${'postgresql'}://postgres:${'hunter2'}@db.example.net:5432/postgres`, 'a.env')).toHaveLength(1);
    expect(findSecrets(`-----BEGIN ${'RSA'} PRIVATE KEY-----`, 'k.pem')).toHaveLength(1);
    expect(findSecrets(`https://${'abcdefghijklmnopqrst'}.supabase.co`, 'a.md')).toHaveLength(1);
  });

  it('lets the placeholders through: the README example, the test project, example addresses', () => {
    expect(findSecrets('VITE_SUPABASE_URL=https://your-project-ref.supabase.co', '.env.example')).toHaveLength(0);
    expect(findSecrets('const SUPABASE = "https://test.supabase.co";', 'e2e/a.mjs')).toHaveLength(0);
    expect(findSecrets(`const EMAIL = '${at('me', 'example.com')}';`, 'e2e/a.mjs')).toHaveLength(0);
    expect(findSecrets(`Co-Authored-By: Claude <${at('noreply', 'anthropic.com')}>`, 'x')).toHaveLength(0);
    expect(findSecrets('uses: actions/checkout@v7, react@18.3.1, @types/node', 'x.yml')).toHaveLength(0);
  });

  it('finds a real-looking address and shows it masked, never in full', () => {
    const address = at('mario.rossi', 'gmail.com');
    const hits = findSecrets(`const owner = "${address}";`, 'src/x.ts');
    expect(hits).toHaveLength(1);
    expect(hits[0].excerpt).toBe('m***@g***.com');
    expect(JSON.stringify(hits)).not.toContain('mario');
    expect(JSON.stringify(hits)).not.toContain('rossi');
  });

  it('mask keeps almost nothing', () => {
    expect(mask(at('someone', 'icloud.com'))).toBe('s***@i***.com');
    expect(mask('abcdefgh')).toBe('abcd***');
  });

  it('a clean file has nothing', () => {
    expect(findSecrets('export const x = 1;\n// ALLOWED_EMAIL is not here\n', 'src/x.ts')).toEqual([]);
  });
});
