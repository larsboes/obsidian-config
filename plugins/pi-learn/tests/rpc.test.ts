import { expect, test } from 'bun:test';
import { stripAnsi } from '../src/rpc';

test('a coloured status becomes plain text', () => {
  expect(stripAnsi('\u001b[38;5;102mme\u001b[39m · 7d \u001b[1m26%\u001b[0m')).toBe('me · 7d 26%');
});
