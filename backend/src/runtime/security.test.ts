import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { allowedOrigin, listenHost, staticPath } from './security';
import { createSession, validateSession } from '../auth/session';
const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });
describe('deployment boundaries', () => {
  it('only explicit allowed origins, no wildcard suffix trust', () => {
    process.env.NODE_ENV='production';process.env.CORS_ORIGINS='https://trusted.example';
    expect(allowedOrigin('https://evil.example','https://app.example/api')).toBe(false);
    expect(allowedOrigin('https://trusted.example','https://app.example/api')).toBe(true);
    expect(allowedOrigin('https://app.example','https://app.example/api')).toBe(true);
  });
  it('refuses unauthenticated network exposure', () => {
    delete process.env.AUTH_PASSWORD;delete process.env.AUTH_PASSWORD_HASH;process.env.HOST='0.0.0.0';
    expect(()=>listenHost()).toThrow();delete process.env.HOST;expect(listenHost()).toBe('127.0.0.1');
  });
  it('revokes existing sessions when auth changes', () => {
    process.env.AUTH_PASSWORD='before';const token=createSession();expect(validateSession(token)).toBe(true);
    process.env.AUTH_PASSWORD='after';expect(validateSession(token)).toBe(false);
  });
  it('blocks hidden files, traversal and dist symlink escapes', () => {
    const dir=mkdtempSync(path.join(tmpdir(),'medkit-static-'));try {
      writeFileSync(path.join(dir,'index.html'),'ok');symlinkSync('/etc/passwd',path.join(dir,'escape'));
      expect(staticPath(dir,'/')).toBe(path.join(dir,'index.html'));
      for(const p of ['/.env','/%2e%2e/etc/passwd','/assets/../.env','/escape','/%zz']) expect(staticPath(dir,p)).toBeNull();
    } finally {rmSync(dir,{recursive:true,force:true});}
  });
});
