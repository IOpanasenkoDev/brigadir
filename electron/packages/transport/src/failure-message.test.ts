import { RequestError } from '@agentclientprotocol/sdk';
import { describe, expect, it } from 'vitest';
import { failureMessage } from './transport';

// spec/agents-and-providers#adapter-launch
describe('failureMessage', () => {
	it('adds the reason an adapter gives in data.details', () => {
		const error = RequestError.internalError({ details: 'spawn Unknown system error -88' });
		expect(failureMessage(error)).toBe('Internal error: spawn Unknown system error -88');
	});
	it('keeps a message without details', () => {
		expect(failureMessage(RequestError.internalError())).toBe('Internal error');
		expect(failureMessage(new Error('Host is stopping'))).toBe('Host is stopping');
	});
	it('uses the fallback for a value that is not an error', () => {
		expect(failureMessage('boom')).toBe('boom');
		expect(failureMessage(undefined, 'Agent startup failed')).toBe('Agent startup failed');
	});
});
