import { isRanzenError, type FailureCode } from '../src/index.js';
import type { DriftSink } from '../src/util.js';

// The RanzenError code a synchronous call throws, or null if it returns.
export function failureCode(work: () => unknown): FailureCode | null {
	try {
		work();
	} catch (error) {
		if (isRanzenError(error)) return error.code;
		throw error;
	}
	return null;
}

// What a LAYOUT_CHANGED failure says ranzen expected, or null if the call returns.
export function expectedLayout(work: () => unknown): string | null {
	try {
		work();
	} catch (error) {
		if (isRanzenError(error) && error.failure.code === 'LAYOUT_CHANGED') {
			return error.failure.expected;
		}
		throw error;
	}
	return null;
}

// A drift sink that records what a parser reports.
export function driftLog(): { drift: DriftSink; details: string[] } {
	const details: string[] = [];
	return { drift: (detail) => void details.push(detail), details };
}
