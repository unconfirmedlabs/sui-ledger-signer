import { expect, test } from 'bun:test';

import {
	assertValidSuiDerivationPath,
	DEFAULT_DERIVATION_PATH,
	isValidSuiDerivationPath,
	suiDerivationPath,
} from './paths';

test('default path matches account 0', () => {
	expect(suiDerivationPath()).toBe(DEFAULT_DERIVATION_PATH);
	expect(suiDerivationPath(0, 0, 0)).toBe(DEFAULT_DERIVATION_PATH);
});

test('account index varies the third component', () => {
	expect(suiDerivationPath(3)).toBe("m/44'/784'/3'/0'/0'");
	expect(suiDerivationPath(1, 2, 4)).toBe("m/44'/784'/1'/2'/4'");
});

test('rejects negative or non-integer indices', () => {
	expect(() => suiDerivationPath(-1)).toThrow(RangeError);
	expect(() => suiDerivationPath(1.5)).toThrow(RangeError);
});

test('validates well-formed paths with or without leading m/', () => {
	expect(isValidSuiDerivationPath("m/44'/784'/0'/0'/0'")).toBe(true);
	expect(isValidSuiDerivationPath("44'/784'/0'/0'/0'")).toBe(true);
	expect(isValidSuiDerivationPath("m/44'/784'/10'/0'/0'")).toBe(true);
});

test('rejects malformed or wrong-coin paths', () => {
	expect(isValidSuiDerivationPath("m/44'/0'/0'/0'/0'")).toBe(false); // wrong coin type
	expect(isValidSuiDerivationPath("m/44'/784'/0'/0'")).toBe(false); // too short
	expect(isValidSuiDerivationPath('not a path')).toBe(false);
	expect(() => assertValidSuiDerivationPath('nope')).toThrow();
});
