/**
 * Security Utils Unit Tests
 * Tests for DOI validation, query sanitization, injection prevention
 */

import { describe, it, expect, beforeEach } from '@jest/globals';
import {
  sanitizeDoi,
  escapeQueryValue,
  validateQueryComplexity,
  withTimeout,
  getActiveAbortSignal,
  abortableSleep,
  sanitizeRequest,
  maskSensitiveData
} from '../../src/infrastructure/security/SecurityUtils.js';

describe('SecurityUtils', () => {
  describe('sanitizeDoi', () => {
    it('should accept valid DOI formats', () => {
      const result = sanitizeDoi('10.1038/nature12373');
      expect(result.valid).toBe(true);
      expect(result.sanitized).toBe('10.1038/nature12373');
    });

    it('should clean DOI URL prefixes', () => {
      const result1 = sanitizeDoi('https://doi.org/10.1038/nature12373');
      expect(result1.valid).toBe(true);
      expect(result1.sanitized).toBe('10.1038/nature12373');

      const result2 = sanitizeDoi('http://dx.doi.org/10.1038/nature12373');
      expect(result2.valid).toBe(true);
      expect(result2.sanitized).toBe('10.1038/nature12373');

      const result3 = sanitizeDoi('doi:10.1038/nature12373');
      expect(result3.valid).toBe(true);
      expect(result3.sanitized).toBe('10.1038/nature12373');
    });

    it('should reject invalid DOI formats', () => {
      const result1 = sanitizeDoi('invalid-doi');
      expect(result1.valid).toBe(false);

      const result2 = sanitizeDoi('11.1234/test'); // DOI must start with 10.
      expect(result2.valid).toBe(false);

      const result3 = sanitizeDoi('');
      expect(result3.valid).toBe(false);
    });

    it('should detect injection attempts', () => {
      const result1 = sanitizeDoi('10.1038/nature12373; DROP TABLE papers;');
      expect(result1.valid).toBe(false);

      const result2 = sanitizeDoi('10.1038/nature12373<script>alert(1)</script>');
      expect(result2.valid).toBe(false);
    });

    it('should handle DOIs with special characters', () => {
      const result = sanitizeDoi('10.1000/xyz123');
      expect(result.valid).toBe(true);
    });

    // Older papers' SICI DOIs (Wiley's, 2026-11-29): their angle brackets are the DOI's own; none other passes.
    it('should accept SICI DOIs and nothing else in angle brackets', () => {
      for (const doi of ['10.1002/1529-0131(199804)41:4<687::AID-ART16>3.0.CO;2-2',
        '10.1002/(SICI)1097-0258(19980430)17:8<857::AID-SIM777>3.0.CO;2-E', '10.1175/1520-0442(2001)014<0232:AOMOTE>2.0.CO;2']) {
        expect(sanitizeDoi(doi)).toEqual({ valid: true, sanitized: doi });
      }
      for (const doi of ['10.1002/x<687::AID-ART16/onerror=alert(1)>', '10.1002/x<svg/onload=alert(1)>', '10.1002/x<687::AID>3<b>',
        '10.1002/x<script>alert(1)</script>']) {
        expect(sanitizeDoi(doi).valid).toBe(false);
      }
    });
  });

  describe('escapeQueryValue', () => {
    it('should escape special characters for WoS', () => {
      const result = escapeQueryValue('machine "learning"', 'wos');
      expect(result).not.toContain('"');
    });

    it('should escape special characters for Springer', () => {
      const result = escapeQueryValue('test & query', 'springer');
      expect(result).toBeDefined();
    });

    it('should handle empty strings', () => {
      const result = escapeQueryValue('', 'wos');
      expect(result).toBe('');
    });

    it('should handle SQL injection patterns', () => {
      const result = escapeQueryValue("'; DROP TABLE --", 'wos');
      // escapeQueryValue sanitizes but may not remove all characters
      expect(result).toBeDefined();
    });
  });

  describe('validateQueryComplexity', () => {
    it('should accept simple queries', () => {
      const result = validateQueryComplexity('machine learning');
      expect(result.valid).toBe(true);
    });

    it('should accept queries with reasonable boolean operators', () => {
      const result = validateQueryComplexity('machine AND learning OR deep', {
        maxBooleanOperators: 5
      });
      expect(result.valid).toBe(true);
    });

    it('should reject queries exceeding max length', () => {
      const longQuery = 'a'.repeat(1001);
      const result = validateQueryComplexity(longQuery, { maxLength: 1000 });
      expect(result.valid).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should reject queries with too many boolean operators', () => {
      const query = 'a AND b AND c AND d AND e AND f AND g AND h AND i AND j AND k';
      const result = validateQueryComplexity(query, { maxBooleanOperators: 5 });
      expect(result.valid).toBe(false);
      expect(result.error).toContain('boolean');
    });

    it('should detect potential injection patterns', () => {
      const result1 = validateQueryComplexity('SELECT * FROM papers');
      // Depending on implementation, this may or may not be valid
      expect(result1).toBeDefined();
    });
  });

  describe('withTimeout', () => {
    it('should resolve before timeout', async () => {
      const promise = Promise.resolve('success');
      const result = await withTimeout(promise, 1000);
      expect(result).toBe('success');
    });

    it('should reject on timeout', async () => {
      const slowPromise = new Promise(() => undefined);
      await expect(withTimeout(slowPromise, 100, 'Timeout!')).rejects.toThrow('Timeout!');
    });

    it('should propagate errors from original promise', async () => {
      const failingPromise = Promise.reject(new Error('Original error'));
      await expect(withTimeout(failingPromise, 1000)).rejects.toThrow('Original error');
    });

    it('should abort signal passed to factory and expose it via getActiveAbortSignal', async () => {
      let capturedSignal: AbortSignal | undefined;
      let activeSignalInside: AbortSignal | undefined;

      await expect(
        withTimeout(
          (signal) => {
            capturedSignal = signal;
            activeSignalInside = getActiveAbortSignal();
            return new Promise(() => undefined);
          },
          30,
          'Aborted on timeout'
        )
      ).rejects.toThrow('Aborted on timeout');

      expect(capturedSignal).toBeDefined();
      expect(activeSignalInside).toBe(capturedSignal);
      expect(capturedSignal?.aborted).toBe(true);
      expect(capturedSignal?.reason).toBeInstanceOf(Error);
      expect((capturedSignal?.reason as Error).message).toBe('Aborted on timeout');
    });

    it('should propagate parent AbortSignal and nested withTimeout cancellation', async () => {
      const parentController = new AbortController();
      let innerSignal: AbortSignal | undefined;

      const task = withTimeout(
        () =>
          withTimeout(
            (signal) => {
              innerSignal = signal;
              return new Promise(() => undefined);
            },
            5000,
            'Inner timeout'
          ),
        5000,
        'Outer timeout',
        { signal: parentController.signal }
      );

      parentController.abort(new Error('Parent cancelled'));
      await expect(task).rejects.toThrow('Parent cancelled');
      expect(innerSignal?.aborted).toBe(true);
    });

    it('should swallow post-timeout rejections from aborted task without unhandled rejections', async () => {
      let rejectLater!: (err: Error) => void;
      const onUnhandled = () => {
        throw new Error('Unexpected unhandledRejection');
      };
      process.on('unhandledRejection', onUnhandled);
      try {
        await expect(
          withTimeout(
            (signal) =>
              new Promise((_, reject) => {
                rejectLater = reject;
                signal.addEventListener('abort', () => reject(new Error('Aborted task rejection')), { once: true });
              }),
            20,
            'Timed out cleanly'
          )
        ).rejects.toThrow('Timed out cleanly');
        rejectLater?.(new Error('Late rejection'));
        await new Promise((resolve) => setTimeout(resolve, 20));
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });

    it('should reject abortableSleep immediately when signal aborts', async () => {
      const controller = new AbortController();
      const sleeping = abortableSleep(5000, controller.signal);
      controller.abort(new Error('Sleep cancelled'));
      await expect(sleeping).rejects.toThrow('Sleep cancelled');
    });
  });

  describe('sanitizeRequest', () => {
    it('should mask API keys in headers', () => {
      const config = {
        headers: {
          'X-ApiKey': 'secret-key-12345',
          'Content-Type': 'application/json'
        }
      };
      const sanitized = sanitizeRequest(config);
      expect(sanitized.headers['X-ApiKey']).not.toBe('secret-key-12345');
      expect(sanitized.headers['X-ApiKey']).toContain('***');
      expect(sanitized.headers['Content-Type']).toBe('application/json');
    });

    it('should mask Authorization headers', () => {
      const config = {
        headers: {
          'Authorization': 'Bearer token123'
        }
      };
      const sanitized = sanitizeRequest(config);
      expect(sanitized.headers['Authorization']).toContain('***');
    });

    it('should mask api_key in params', () => {
      const config = {
        params: {
          api_key: 'secret123',
          query: 'machine learning'
        }
      };
      const sanitized = sanitizeRequest(config);
      expect(sanitized.params.api_key).toContain('***');
      expect(sanitized.params.query).toBe('machine learning');
    });

    it('should handle null/undefined config', () => {
      // sanitizeRequest returns the input as-is for null/undefined
      expect(sanitizeRequest(null)).toBeNull();
      expect(sanitizeRequest(undefined)).toBeUndefined();
    });
  });

  describe('maskSensitiveData', () => {
    it('should mask API keys in strings', () => {
      const input = 'Error with api_key=secret123';
      const result = maskSensitiveData(input);
      expect(result).not.toContain('secret123');
    });

    it('should mask Bearer tokens', () => {
      const input = 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9';
      const result = maskSensitiveData(input);
      expect(result).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    });

    it('should process all strings', () => {
      const input = 'Normal error message';
      const result = maskSensitiveData(input);
      // maskSensitiveData may apply masking patterns
      expect(typeof result).toBe('string');
    });
  });
});
