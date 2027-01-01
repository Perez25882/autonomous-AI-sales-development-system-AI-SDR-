import { expect, it } from 'vitest';
import { tlsFor } from '../../src/server/db.js';

it('encrypts every database connection except to this machine', () => {
  expect(tlsFor('postgres://app_server:x@127.0.0.1:5432/postgres')).toBe(false);
  expect(tlsFor('postgres://app_server:x@db.example.com:6543/postgres')).toBe('require');
  expect(tlsFor('postgres://app_server:x@db.example.com:6543/postgres?sslmode=disable')).toBe('require');
});
