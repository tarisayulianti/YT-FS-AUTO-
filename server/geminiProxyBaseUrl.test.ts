import assert from 'node:assert/strict';
import test from 'node:test';
import { getValidatedGeminiBaseUrl } from './config';

test('GEMINI_BASE_URL kosong berarti endpoint resmi Google', () => {
  assert.equal(getValidatedGeminiBaseUrl(''), '');
  assert.equal(getValidatedGeminiBaseUrl('   '), '');
});

test('proxy vault Gemini lokal diizinkan', () => {
  assert.equal(getValidatedGeminiBaseUrl('http://127.0.0.1:8789'), 'http://127.0.0.1:8789');
  assert.equal(getValidatedGeminiBaseUrl('http://localhost:8789/'), 'http://localhost:8789');
});

test('base URL Gemini asing fail-closed ke endpoint resmi', () => {
  assert.equal(getValidatedGeminiBaseUrl('https://evil.example.com'), '');
  assert.equal(getValidatedGeminiBaseUrl('http://127.0.0.1:9999'), '');
  assert.equal(getValidatedGeminiBaseUrl('https://generativelanguage.googleapis.com'), '');
});
